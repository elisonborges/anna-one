import {portalDate,portalTimestamp} from './portal-display.js?v=119-r13';
import {commercialToday} from './commercial-retry.js?v=119-r13';
export function createMarketingPanel({host,status,refresh,request,authorized,mode}){
 let revision=0,company='',busy=false;
 const n=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!==undefined)e.textContent=String(txt);if(cls)e.className=cls;return e;};
 const input=(name,type='text',max=150)=>{const e=n('input');e.name=name;e.type=type;e.required=true;if(type==='text')e.maxLength=max;return e;};
 const select=(name,items,optional=false)=>{const e=n('select');e.name=name;e.required=!optional;const p=n('option',optional?'Sem campanha':'Selecione');p.value='';e.append(p);for(const [id,label] of items){const o=n('option',label);o.value=id;e.append(o);}return e;};
 const field=(label,e)=>{const l=n('label',label);l.append(e);e.setAttribute('aria-label',label);return l;};
 const money=v=>{const s=String(v),[a,b='']=s.split('.');return 'R$ '+a.replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+b.padEnd(2,'0');};
 const number=(name,max,decimal=false)=>{const e=input(name,'number');e.min='0';e.max=max;e.step=decimal?'0.01':'1';return e;};
 const code=()=>{const e=input('code','text',40);e.pattern='[A-Z0-9][A-Z0-9._-]{0,39}';return e;};
 const alive=r=>r===revision&&authorized();
 const states={draft:'Rascunho',active:'Ativa',paused:'Pausada',completed:'Concluída',cancelled:'Cancelada'};
 const kinds={direct:'Direto',partner:'Parceiro',retail:'Varejo',digital:'Digital',marketplace:'Marketplace',other:'Outro'};
 const transitions={draft:['active','cancelled'],active:['paused','completed','cancelled'],paused:['active','completed','cancelled'],completed:[],cancelled:[]};
 function reset(){revision++;company='';host.replaceChildren();host.hidden=true;status.textContent='Aguardando consulta.';refresh.disabled=false;}
 function form(parent,title,fields,path,transform=x=>x){
  const r=revision,f=n('form',undefined,'corporate-box'),grid=n('div',undefined,'filters finance-fields'),b=n('button','Registrar','btn'),msg=n('p'),confirm=input('confirmed','checkbox');b.type='submit';msg.setAttribute('role','status');
  for(const [label,e] of fields)grid.append(field(label,e));
  const actions=n('div',undefined,'marketing-actions');actions.append(field('Confirmo os dados deste registro',confirm),b);f.append(n('h4',title),grid,actions,msg);parent.append(f);let op=null,key=null;
  f.addEventListener('input',e=>{if(e.target!==confirm)confirm.checked=false;});
  f.addEventListener('submit',async e=>{e.preventDefault();if(!alive(r)||busy||!confirm.checked)return;busy=true;b.disabled=true;try{const data=transform(Object.fromEntries(new FormData(f))),k=JSON.stringify(data);if(k!==key){key=k;op=crypto.randomUUID();}const d=await request(path,'POST',{...data,confirmed:true,request_id:op});if(!d?.item)throw Error('Confirmação não recebida.');if(alive(r))await load();}catch(err){if(alive(r))msg.textContent=err.message;}finally{busy=false;b.disabled=false;}});return f;
 }
 async function history(c,card,r){
  const detail=n('div',undefined,'corporate-box'),b=n('button','Consultar histórico e resultados','btn light');b.type='button';card.append(b,detail);
  b.addEventListener('click',async()=>{if(!alive(r)||b.disabled)return;b.disabled=true;detail.replaceChildren(n('p','Consultando...'));try{
   const d=await request('/v1/marketing/campaigns/'+c.id+'/history');if(!alive(r))return;if(!Array.isArray(d.events)||!Array.isArray(d.results))throw Error('Histórico inválido.');detail.replaceChildren(n('h4','Histórico da campanha'));
   for(const e of d.events)detail.append(n('p','Revisão '+e.revision+' · '+states[e.status]+' · '+e.reason+' · '+portalTimestamp(e.created_at)));
   if(!d.events.length)detail.append(n('p','Ainda sem transições.'));
   detail.append(n('h4','Resultados diários · até 1.000 revisões'));
   for(const x of d.results)detail.append(n('p',portalDate(x.reported_on)+' · revisão '+x.revision+' · '+x.impressions+' impressões · '+x.leads+' leads · '+x.conversions+' conversões · '+money(x.spend)+' · '+x.source_reference));
   if(['active','paused','completed'].includes(c.status)){
    const day=input('reported_on','date');day.min=c.start_on;day.max=c.end_on<commercialToday()?c.end_on:commercialToday();
    let selectedDay='',latestRevision=null,daySequence=0;
    const dailyForm=form(detail,'Registrar ou corrigir resultado diário (substitui a medição daquele dia)',[['Data',day],['Impressões',number('impressions','1000000000000')],['Leads',number('leads','1000000000000')],['Conversões dos leads informados',number('conversions','1000000000000')],['Investimento BRL',number('spend','99999999999999.99',true)],['Fonte / referência',input('source_reference','text',200)]],'/v1/marketing/campaigns/'+c.id+'/results',p=>{if(selectedDay!==p.reported_on||latestRevision===null)throw Error('Aguarde a consulta do dia.');return {...p,revision:latestRevision+1};});
    const submit=dailyForm.querySelector('button[type=submit]'),notice=dailyForm.querySelector('[role=status]');submit.disabled=true;
    day.addEventListener('input',async()=>{const seq=++daySequence,chosen=day.value;selectedDay='';latestRevision=null;submit.disabled=true;if(!chosen||!day.checkValidity())return;
     notice.textContent='Consultando revisão do dia...';try{const latest=await request('/v1/marketing/campaigns/'+c.id+'/history?day='+encodeURIComponent(chosen));if(!alive(r)||seq!==daySequence)return;if(!Array.isArray(latest.results)||latest.results.some(x=>x.reported_on!==chosen))throw Error('Revisão do dia indisponível.');selectedDay=chosen;latestRevision=Math.max(0,...latest.results.map(x=>x.revision));notice.textContent=latestRevision?'Correção: revisão '+(latestRevision+1)+' de '+portalDate(chosen):'Primeiro registro do dia.';submit.disabled=false;}catch(err){if(alive(r)&&seq===daySequence)notice.textContent=err.message;}});

   }
  }catch(e){if(alive(r))detail.replaceChildren(n('p',e.message));}finally{b.disabled=false;}});
 }
 async function load(){
  if(!authorized())return;const r=++revision;host.replaceChildren();host.hidden=true;refresh.disabled=true;status.textContent='Consultando empresa e registros...';
  try{
   const ctx=await request('/v1/context');if(!alive(r))return;if(ctx?.[mode==='marketing'?'marketing':'commercial_channels']!==true)throw Error('Área restrita ao proprietário.');
   const base=await request('/v1/marketing');if(!alive(r))return;if(!Array.isArray(base?.companies))throw Error('Empresas indisponíveis.');
   if(!base.companies.some(x=>x.id===company))company=base.companies[0]?.id||'';
   if(!company){host.append(n('p','Cadastre uma empresa ativa para continuar.'));host.hidden=false;status.textContent='Nenhuma empresa disponível.';return;}
   const companySelect=select('company',base.companies.map(x=>[x.id,x.name]));companySelect.value=company;const companyBar=n('div',undefined,'filters finance-fields');companyBar.append(field('Empresa',companySelect));host.append(companyBar);companySelect.addEventListener('change',()=>{company=companySelect.value;load();});
   const d=await request((mode==='marketing'?'/v1/marketing':'/v1/commercial-channels')+'?company='+encodeURIComponent(company));if(!alive(r))return;if(d?.allowed!==true)throw Error('Empresa indisponível.');
   if(mode==='marketing'){
    if(!Array.isArray(d.campaigns))throw Error('Campanhas indisponíveis.');
    host.append(n('p','Planejamento e medição agregada manual. Não envia publicidade, não coleta dados pessoais nem registra despesas financeiras automaticamente.'));
    form(host,'Nova campanha',[['Código',code()],['Nome',input('name')],['Objetivo',input('objective','text',500)],['Início',input('start_on','date')],['Fim',input('end_on','date')],['Orçamento BRL',number('budget','99999999999999.99',true)]],'/v1/marketing/campaigns',p=>({...p,company_id:company}));
    for(const c of d.campaigns){const card=n('article',undefined,'business-card');card.append(n('h3',c.code+' · '+c.name),n('p',states[c.status]+' · '+portalDate(c.start_on)+' a '+portalDate(c.end_on)),n('p',c.objective),n('p','Orçamento '+money(c.budget)+' · Investimento informado '+money(c.spend)),n('p',c.impressions+' impressões · '+c.leads+' leads · '+c.conversions+' conversões'));
     if(transitions[c.status]?.length)form(card,'Alterar situação',[['Situação',select('status',transitions[c.status].map(x=>[x,states[x]]))],['Justificativa',input('reason','text',300)]],'/v1/marketing/campaigns/'+c.id+'/transition',p=>({...p,revision:c.revision+1}));
     await history(c,card,r);if(!alive(r))return;host.append(card);}
    if(!d.campaigns.length)host.append(n('p','Nenhuma campanha cadastrada.'));status.textContent='Consulta concluída. Até 200 campanhas recentes. Totais usam a revisão mais recente de cada dia.';
   }else{
    if(![d.channels,d.proposals,d.campaigns,d.links].every(Array.isArray))throw Error('Dados comerciais indisponíveis.');
    host.append(n('p','Atribuição explícita de propostas. Valores de pedidos BRL não representam receita recebida, comissão ou causalidade de campanha.'));
    form(host,'Novo canal',[['Código',code()],['Nome',input('name')],['Tipo',select('kind',Object.entries(kinds))]],'/v1/commercial-channels',p=>({...p,company_id:company}));
    for(const c of d.channels)host.append(n('article',c.code+' · '+c.name+' · '+kinds[c.kind]+' | '+c.proposals+' propostas · '+c.orders+' pedidos · '+money(c.order_value),'business-card'));
    if(d.channels.length&&d.proposals.length)form(host,'Atribuir proposta',[['Proposta',select('proposal_id',d.proposals.map(x=>[x.id,x.code+' · '+x.title]))],['Canal',select('channel_id',d.channels.map(x=>[x.id,x.name]))],['Campanha (opcional)',select('campaign_id',d.campaigns.map(x=>[x.id,x.name]),true)],['Justificativa',input('reason','text',200)]],'/v1/commercial-attributions',p=>({...p,company_id:company}));
    host.append(n('h3','Histórico de atribuições'));for(const x of d.links){const card=n('article',undefined,'business-card');card.append(n('p',x.proposal_code+' · '+x.title+' · '+x.channel_name+(x.campaign_name?' · '+x.campaign_name:'')),n('p',x.revoked_at?'Desvinculado em '+portalTimestamp(x.revoked_at)+': '+x.revoke_reason:'Ativo: '+x.reason));if(!x.revoked_at)form(card,'Desvincular atribuição',[['Justificativa',input('reason','text',200)]],'/v1/commercial-attributions/'+x.id+'/revoke');host.append(card);}
    status.textContent='Consulta concluída. Até 200 canais, propostas e campanhas; 500 atribuições recentes. Indicadores consideram todos os vínculos ativos do canal.';
   }
   host.hidden=false;
  }catch(e){if(alive(r)){host.replaceChildren();host.hidden=true;status.textContent=e.message;}}finally{if(alive(r))refresh.disabled=false;}
 }
 refresh.addEventListener('click',load);return {load,reset};
}
