const dateBr=v=>typeof v==='string'?v.replace(/^(\d{4})-(\d{2})-(\d{2})$/,'$3/$2/$1'):v??'—';
// Projetos empresariais: escopo operacional por empresa.
const kinds={phase:'Etapa',task:'Tarefa',deliverable:'Entregável',milestone:'Marco'},states={draft:'Rascunho',active:'Em execução',pending:'Pendente',in_progress:'Em execução',completed:'Concluído',cancelled:'Cancelado'};
export function createProjectsPanel({host,status,refresh,request,authorized}){
 let rev=0,company='',selected='',busy=false;
 const n=(tag,value,cls)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=String(value);if(cls)e.className=cls;return e;};
 const input=(name,type='text',max=120)=>{const e=n('input');e.name=name;e.type=type;e.required=true;if(type==='text')e.maxLength=max;return e;};
 const select=(name,items)=>{const e=n('select');e.name=name;e.required=true;const p=n('option','Selecione');p.value='';e.append(p);for(const [id,label] of items){const o=n('option',label);o.value=id;e.append(o);}return e;};
 const field=(label,e)=>{const l=n('label',label);l.append(e);return l;},check=()=>input('confirmed','checkbox'),alive=r=>r===rev&&authorized();
 function clear(){rev++;host.replaceChildren();host.hidden=true;refresh.disabled=false;status.textContent='Aguardando consulta.';}
 function reset(){company='';selected='';clear();}
 function form(parent,title,fields,path,transform=x=>x){
  const f=n('form',undefined,'corporate-box'),box=n('div',undefined,'filters'),button=n('button','Registrar','btn'),msg=n('p');msg.setAttribute('role','status');button.type='submit';
  for(const [label,el] of fields)box.append(field(label,el));f.append(n('h4',title),box,button,msg);parent.append(f);let op=null,key=null;const r=rev;
  f.addEventListener('submit',async e=>{e.preventDefault();if(busy||!alive(r))return;busy=true;button.disabled=true;try{const p=transform(Object.fromEntries(new FormData(f))),k=JSON.stringify(p);if(k!==key){key=k;op=crypto.randomUUID();}const d=await request(path,'POST',{...p,request_id:op});if(!d?.item)throw Error('Confirmação não recebida. Consulte o registro antes de repetir.');if(alive(r)){if(path==='/v1/projects')selected=d.item.id;await load();}}catch(err){if(alive(r))msg.textContent=err.message;}finally{busy=false;button.disabled=false;}});
 }
 function eventForm(parent,path,choices){if(choices.length)form(parent,'Atualizar situação',[['Situação',select('status',choices.map(x=>[x,states[x]]))],['Justificativa',input('reason','text',300)],['Confirmo alteração',check()]],path,p=>({...p,confirmed:true}));}
 function history(parent,events){if(!events.length)return;const d=n('details'),list=n('ol');d.append(n('summary','Histórico'));for(const e of events)list.append(n('li',states[e.status]+' · '+new Date(e.created_at).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})+' · '+e.reason));d.append(list);parent.append(d);}
 async function load(){
  if(!authorized())return;clear();const r=rev;refresh.disabled=true;status.textContent='Verificando acesso operacional...';
  try{const scope=await request('/v1/operations');if(!alive(r))return;if(!Array.isArray(scope?.companies))throw Error('Resposta inválida.');const allowed=scope.companies.filter(c=>c.allowed===true);if(!allowed.some(c=>c.id===company)){company=allowed[0]?.id||'';selected='';}
   if(!company){host.append(n('p','Conceda acesso por empresa na Gestão operacional.'));host.hidden=false;status.textContent='Sem concessão operacional.';return;}
   const chooser=select('company',allowed.map(c=>[c.id,c.name]));chooser.value=company;chooser.addEventListener('change',()=>{company=chooser.value;selected='';load();});host.append(field('Empresa',chooser));
   const d=await request('/v1/projects?'+new URLSearchParams({company}));if(!alive(r))return;if(d?.allowed!==true||!Array.isArray(d.items))throw Error('Projetos indisponíveis.');
   form(host,'Cadastrar projeto',[['Código',input('code','text',30)],['Título',input('title')],['Descrição',input('description','text',1000)],['Início previsto',input('planned_on','date')],['Prazo',input('due_on','date')],['Confirmo cadastro',check()]],'/v1/projects',p=>({...p,company_id:company,confirmed:true}));
   if(!d.items.length){host.append(n('p','Nenhum projeto cadastrado.'));host.hidden=false;status.textContent='Consulta concluída.';return;}
   if(!d.items.some(x=>x.id===selected))selected=d.items[0].id;const picker=select('project',d.items.map(x=>[x.id,x.code+' · '+x.title+' · '+states[x.status]]));picker.value=selected;picker.addEventListener('change',()=>{selected=picker.value;load();});host.append(field('Projeto',picker));
   const p=d.items.find(x=>x.id===selected),v=await request('/v1/projects/'+p.id);if(!alive(r))return;if(v?.id!==p.id||![v.items,v.dependencies,v.events].every(Array.isArray))throw Error('Detalhe indisponível.');
   host.append(n('h3',p.code+' · '+p.title),n('p',p.description),n('p',dateBr(p.planned_on)+' a '+dateBr(p.due_on)+' · '+states[v.status]),n('p','Itens concluídos (exceto etapas): '+p.completed_count+' / '+p.item_count));
   history(host,v.events);const complete=Number(v.item_count)===v.items.length&&Number(v.dependency_count)===v.dependencies.length;if(!complete)host.append(n('p','Detalhe parcial: ações de planejamento e execução desabilitadas nesta consulta.','muted'));
   const items=v.items,phases=items.filter(x=>x.kind==='phase'),work=items.filter(x=>x.kind!=='phase'),terminal=x=>['completed','cancelled'].includes(x.status),find=id=>items.find(x=>x.id===id);
   const projectChoices=[];if(complete){if(v.status==='draft'&&work.some(x=>x.status==='pending')&&phases.filter(x=>x.status==='pending').every(x=>work.some(y=>y.phase_id===x.id&&y.status==='pending')))projectChoices.push('active');if(v.status==='active'&&items.every(terminal)&&work.some(x=>x.status==='completed'))projectChoices.push('completed');if(['draft','active'].includes(v.status)&&items.every(terminal))projectChoices.push('cancelled');}eventForm(host,'/v1/projects/'+p.id+'/events',projectChoices);
   if(complete&&v.status==='draft'){
    form(host,'Adicionar etapa',[['Título',input('title')],['Início previsto',input('planned_on','date')],['Prazo',input('due_on','date')]],'/v1/projects/'+p.id+'/items',x=>({...x,kind:'phase'}));
    const openPhases=phases.filter(x=>x.status==='pending');if(openPhases.length)form(host,'Adicionar tarefa, entregável ou marco',[['Etapa',select('phase_id',openPhases.map(x=>[x.id,x.title]))],['Tipo',select('kind',Object.entries(kinds).filter(([k])=>k!=='phase'))],['Título',input('title')],['Início previsto',input('planned_on','date')],['Prazo (igual ao início para marco)',input('due_on','date')]],'/v1/projects/'+p.id+'/items');
    const pending=work.filter(x=>x.status==='pending');if(pending.length>1){const before=select('predecessor_id',pending.map(x=>[x.id,x.title+' · '+dateBr(x.due_on)])),after=select('successor_id',[]);before.addEventListener('change',()=>{after.replaceChildren();const b=n('option','Selecione');b.value='';after.append(b);const a=find(before.value);if(a)for(const x of pending.filter(x=>a.due_on<x.planned_on&&!v.dependencies.some(d=>d.predecessor_id===a.id&&d.successor_id===x.id))){const o=n('option',x.title+' · '+x.planned_on);o.value=x.id;after.append(o);}});form(host,'Adicionar dependência',[['Predecessora',before],['Sucessora (início após o prazo anterior)',after],['Confirmo dependência',check()]],'/v1/projects/'+p.id+'/dependencies',x=>({...x,confirmed:true}));}
   }
   host.append(n('h3','Cronograma e entregas'),n('p','Ordenação por datas previstas. Dependências fim–início entre dias distintos; não há replanejamento automático.'));
   for(const x of items){const card=n('article',undefined,'business-card');card.append(n('h4',kinds[x.kind]+' · '+x.title),n('p',dateBr(x.planned_on)+' a '+dateBr(x.due_on)+' · '+states[x.status]));if(x.phase_id)card.append(n('p','Etapa: '+(find(x.phase_id)?.title||'Etapa anterior')));const predecessors=v.dependencies.filter(d=>d.successor_id===x.id).map(d=>find(d.predecessor_id));for(const a of predecessors)card.append(n('p','Depende de: '+(a?a.title+' · '+states[a.status]:'Item anterior')));history(card,x.events);
    const next=[],children=items.filter(i=>i.phase_id===x.id),successors=v.dependencies.filter(d=>d.predecessor_id===x.id).map(d=>find(d.successor_id));
    if(complete&&v.status==='active'&&x.status==='pending'&&(x.kind==='phase'||find(x.phase_id)?.status==='in_progress')&&predecessors.every(i=>i?.status==='completed'))next.push('in_progress');
    if(complete&&v.status==='active'&&x.status==='in_progress'&&(x.kind!=='phase'||(children.every(terminal)&&children.some(i=>i.status==='completed'))))next.push('completed');
    if(complete&&['draft','active'].includes(v.status)&&!terminal(x)&&children.every(terminal)&&successors.every(i=>i&&terminal(i)))next.push('cancelled');
    eventForm(card,'/v1/project-items/'+x.id+'/events',next);host.append(card);}
   const [resources,records]=await Promise.all([request('/v1/operations/resources?'+new URLSearchParams({company})),request('/v1/projects/'+p.id+'/resources')]);if(!alive(r))return;if(!Array.isArray(resources?.items)||records?.id!==p.id||![records.allocations,records.costs].every(Array.isArray))throw Error('Recursos ou custos indisponíveis.');
   const money=x=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(x)),cats={labor:'Mão de obra',materials:'Materiais',equipment:'Equipamentos',travel:'Deslocamento',third_party:'Terceiros',other:'Outros'};
   const voidForm=(card,kind,id)=>form(card,'Anular registro',[['Justificativa',input('reason','text',200)],['Confirmo anulação',check()]],'/v1/projects/'+kind+'/'+id+'/void',x=>({...x,confirmed:true}));
   host.append(n('h3','Recursos do projeto'),n('p','Reservas por dia inteiro, compartilhadas com ordens de serviço e locações. Cadastre recursos em Recursos e custos.'));
   const allocItems=work.filter(x=>['pending','in_progress'].includes(x.status));if(complete&&['draft','active'].includes(v.status)&&allocItems.length&&resources.items.length)form(host,'Reservar recurso',[['Item',select('item_id',allocItems.map(x=>[x.id,x.title+' · '+dateBr(x.planned_on)+' a '+x.due_on]))],['Recurso',select('resource_id',resources.items.map(x=>[x.id,x.code+' · '+x.label]))],['Início',input('start_on','date')],['Fim',input('end_on','date')],['Confirmo reserva',check()]],'/v1/projects/allocations',x=>({...x,confirmed:true}));
   for(const x of records.allocations){const card=n('article',undefined,'business-card');card.append(n('p',x.title+' · '+x.code+' · '+x.label+' · '+dateBr(x.start_on)+' a '+dateBr(x.end_on)+(x.voided_at?' · Anulada: '+x.void_reason:'')));if(!x.voided_at)voidForm(card,'allocations',x.id);host.append(card);}
   host.append(n('h3','Orçamento e custos'),n('p','Previsto: '+money(records.planned_total)+' · Realizado informado: '+(records.actual_count?money(records.actual_total):'Sem registros')),n('p','Custos manuais gerenciais; não geram lançamentos financeiros, nem comprovam pagamento.'));
   const amount=input('amount','number');amount.min='0.01';amount.max='999999999999.99';amount.step='0.01';const kindsCost=v.status==='draft'?[['planned','Previsto']]:[['actual','Realizado']];
   form(host,'Registrar custo',[['Tipo',select('kind',kindsCost)],['Categoria',select('category',Object.entries(cats))],['Referência',input('reference')],['Valor (R$)',amount],['Data',input('incurred_on','date')],['Confirmo valor',check()]],'/v1/projects/costs',x=>({...x,project_id:p.id,confirmed:true}));
   for(const x of records.costs){const card=n('article',undefined,'business-card');card.append(n('p',(x.kind==='planned'?'Previsto':'Realizado')+' · '+cats[x.category]+' · '+money(x.amount)+' · '+dateBr(x.incurred_on)+' · '+x.reference+(x.voided_at?' · Anulado: '+x.void_reason:'')));if(!x.voided_at)voidForm(card,'costs',x.id);host.append(card);}
   host.append(n('h3','Conciliação financeira de custos'));
   try{
    const fin=await request('/v1/projects/'+p.id+'/finance');if(!alive(r))return;if(fin?.id!==p.id||![fin.costs,fin.payables,fin.links].every(Array.isArray))throw Error('Integração indisponível.');
    host.append(n('p','Vincule custo realizado a conta a pagar existente, de valor integral idêntico. Confira credor, documento e valor; o vínculo não gera pagamento nem novo lançamento.'));
    if(fin.costs.length&&fin.payables.length){const cost=select('cost_id',fin.costs.map(x=>[x.id,x.reference+' · '+money(x.amount)])),obligation=select('obligation_id',[]);cost.addEventListener('change',()=>{obligation.replaceChildren();const o=n('option','Selecione');o.value='';obligation.append(o);const c=fin.costs.find(x=>x.id===cost.value);for(const x of fin.payables.filter(x=>c&&x.amount===c.amount)){const a=n('option',x.code+' · '+x.title+' · '+x.counterparty_name+' · '+money(x.amount));a.value=x.id;obligation.append(a);}});form(host,'Vincular obrigação',[['Custo realizado',cost],['Conta a pagar',obligation],['Justificativa',input('reason','text',200)],['Confirmo conferência',check()]],'/v1/projects/'+p.id+'/finance',x=>({...x,confirmed:true}));}
    for(const x of fin.links){const card=n('article',undefined,'business-card');card.append(n('p',x.reference+' · '+x.code+' · '+x.title+' · '+x.counterparty_name),n('p','Valor '+money(x.amount)+' · Saldo atual '+money(x.remaining)),n('p',x.revoked_at?'Desvinculado: '+x.revoke_reason:x.cost_voided_at?'Atenção: custo anulado; conferir vínculo':'Vínculo ativo · '+x.reason));if(!x.revoked_at)form(card,'Desvincular obrigação',[['Justificativa',input('reason','text',200)],['Confirmo desvinculação',check()]],'/v1/projects/finance-links/'+x.id+'/revoke',x=>({...x,confirmed:true}));host.append(card);}
    if(!fin.links.length)host.append(n('p','Nenhum vínculo registrado.'));
   }catch(err){if(!alive(r))return;host.append(n('p','Conciliação financeira indisponível: '+err.message));}
   host.append(n('h3','Referência externa — AnnA Nexus'));
   try{
    const ext=await request('/v1/operations/external-links?'+new URLSearchParams({company,project:p.id}));if(!alive(r))return;if(ext?.allowed!==true||!Array.isArray(ext.items))throw Error('Referências indisponíveis.');
    host.append(n('p','Consulta ao Nexus sob demanda, com a sessão atual. O vínculo é registrado somente no Business após conferência no Nexus. Não cria ou altera projetos externos.'));
    const query=new URLSearchParams({company,project:p.id});
    const getProjects=async org=>{const d=await request('/v1/nexus/projects?'+query+'&org='+encodeURIComponent(org));if(d?.read_only!==true||!Array.isArray(d.items))throw Error('Listagem Nexus inválida.');return d.items;};
    if(!ext.items.some(x=>!x.revoked_at)){
     const block=n('section',undefined,'corporate-box'),loadOrg=n('button','Consultar organizações Nexus','btn'),result=n('div'),msg=n('p');loadOrg.type='button';msg.setAttribute('role','status');block.append(loadOrg,msg,result);host.append(block);
     loadOrg.addEventListener('click',async()=>{if(!alive(r)||loadOrg.disabled)return;loadOrg.disabled=true;result.replaceChildren();msg.textContent='Consultando Nexus...';try{
      const d=await request('/v1/nexus/organizations?'+query);if(!alive(r))return;if(d?.read_only!==true||!Array.isArray(d.items))throw Error('Listagem Nexus inválida.');
      if(!d.items.length){msg.textContent='Nenhuma organização Nexus autorizada.';return;}
      const org=select('external_scope',d.items.map(x=>[x.id,x.name])),project=select('external_ref',[]),panel=n('div');let selection=0;
      result.append(field('Organização Nexus',org),panel);msg.textContent='Selecione a organização correspondente à empresa Business. Não há correspondência automática.';
      org.addEventListener('change',async()=>{const seq=++selection,chosen=org.value;panel.replaceChildren();if(!chosen)return;msg.textContent='Consultando projetos autorizados...';try{
       const items=await getProjects(chosen);if(!alive(r)||seq!==selection||chosen!==org.value)return;
       if(!items.length){msg.textContent='Nenhum projeto autorizado nesta organização.';return;}
       const pick=select('external_ref',items.map(x=>[x.id,x.name+(x.paused?' · Pausado':'')+(x.status?' · '+x.status:'')]));
       form(panel,'Vincular projeto Nexus',[['Projeto autorizado',pick],['Justificativa',input('reason','text',200)],['Confirmo a correspondência entre empresa e organização',check()]],'/v1/operations/external-links',x=>({...x,external_scope:chosen,company_id:company,project_id:p.id,provider:'nexus',confirmed:true}));msg.textContent='Projeto será conferido novamente ao registrar.';
      }catch(err){if(alive(r)&&seq===selection)msg.textContent=err.message;}});
     }catch(err){if(alive(r))msg.textContent=err.message;}finally{loadOrg.disabled=false;}});
    }
    for(const x of ext.items){const card=n('article',undefined,'business-card');card.append(n('p',x.external_scope+' · '+x.external_ref),n('p',x.revoked_at?'Desvinculado: '+x.revoke_reason:'Referência ativa · '+x.reason),n('p',x.verification_method==='api'?'Conferido pela API ao vincular: '+x.verified_at:x.verification_method==='manual'?'Registro manual · sem verificação externa':'Registro anterior · procedência não comprovada'));
     if(!x.revoked_at){const verify=n('button','Consultar situação no Nexus','btn light'),info=n('p');verify.type='button';info.setAttribute('role','status');card.append(verify,info);verify.addEventListener('click',async()=>{if(!alive(r)||verify.disabled)return;verify.disabled=true;info.textContent='Consultando...';try{const items=await getProjects(x.external_scope);if(!alive(r))return;const current=items.find(z=>z.id.toLowerCase()===x.external_ref.toLowerCase());info.textContent=current?'Nexus: '+current.name+' · '+(current.paused?'Pausado':current.status||'Situação não informada'):'Projeto não localizado entre os autorizados. Confira a referência e a concessão.';}catch(err){if(alive(r))info.textContent=err.message;}finally{verify.disabled=false;}});
      form(card,'Desvincular referência',[['Justificativa',input('reason','text',200)],['Confirmo desvinculação',check()]],'/v1/operations/external-links/'+x.id+'/revoke',p=>({...p,confirmed:true}));}host.append(card);}

   }catch(err){if(!alive(r))return;host.append(n('p','Referências externas indisponíveis: '+err.message));}
   host.hidden=false;status.textContent='Consulta concluída. Até 100 projetos recentes, 500 itens e 2000 dependências por projeto.';
  }catch(err){if(alive(r)){host.replaceChildren();host.hidden=true;status.textContent=err.message;}}finally{if(alive(r))refresh.disabled=false;}
 }
 refresh.addEventListener('click',load);return {load,reset};
}
