import {portalDate} from './portal-display.js?v=119-r19';
const categories={finance:'Financeiro',contracts:'Contratos e pedidos',licenses:'Licenças',documents:'GED',fiscal:'Fiscal',accounting:'Central Contábil',purchases:'Compras',integrations:'Integrações',portal:'Acessos ao portal'};
const priorities={overdue:'Vencida',today:'Vence hoje',upcoming:'A vencer em até 30 dias',review:'Conferir'};
const destinations={
 installment:['finance','finance'],contract_expiry:['contracts','contracts'],order_without_contract:['contracts','contracts'],
 license_expiry:['licenses','licenses'],license_contract_closed:['licenses','licenses'],
 document_expiry:['documents','ged'],document_without_pdf:['documents','ged'],
 fiscal_deadline:['fiscal','fiscal-agenda'],fiscal_preparation:['fiscal','fiscal-documents'],
 accounting_pendency:['accounting','portal-publications'],purchase_receipt:['purchases','purchases'],
 checkout_review:['integrations','commercial-offers'],connect_review:['integrations','connect'],portal_expiry:['portal','portal-grants']
};
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const int=x=>Number.isSafeInteger(x)&&x>=0;
const money=x=>{if(x===null)return '—';if(typeof x!=='string'||!/^(?:0|[1-9]\d*)\.\d{2}$/.test(x))throw Error('Saldo inválido.');const [whole,cents]=x.split('.');return 'R$ '+whole.replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+cents;};
function destination(r){
 const d=Object.hasOwn(destinations,r?.kind)?destinations[r.kind]:null;
 if(!d||d[0]!==r.category||!uuid(r.entry_id)||!uuid(r.target_id)||!Object.hasOwn(priorities,r.priority)||(r.kind==='checkout_review'?!uuid(r.company_id):r.company_id!==null)||!(r.due_on===null||date(r.due_on)))throw Error('Referência de pendência inválida.');
 for(const k of ['reference','title','reason'])if(typeof r[k]!=='string'||!r[k]||r[k].length>500)throw Error('Referência de pendência inválida.');
 money(r.amount);
 return {view:d[1],kind:r.kind,target_id:r.target_id,company_id:r.company_id};
}
export function validatePendingResponse(d,page){
 if(d?.schema_version!==1||d.read_only!==true||d.automatic_actions!==false||!date(d.as_of)||d.horizon_days!==30||d.limit!==50||d.page!==page||!int(d.total)||!int(d.filtered_total)||d.filtered_total>d.total||!Array.isArray(d.items)||d.items.length>50||d.items.length!==Math.min(50,Math.max(0,d.filtered_total-(page-1)*50)))throw Error('Resposta de pendências não confirmada.');
 if(!d.counts||Object.keys(priorities).some(k=>!int(d.counts[k]))||Object.keys(priorities).reduce((x,k)=>x+d.counts[k],0)!==d.total||!d.category_counts||Object.keys(d.category_counts).some(k=>!Object.hasOwn(categories,k)||!int(d.category_counts[k]))||Object.values(d.category_counts).reduce((x,y)=>x+y,0)!==d.total)throw Error('Contagens de pendências não confirmadas.');
 const keys=d.items.map(r=>{destination(r);return r.kind+':'+r.entry_id;});if(new Set(keys).size!==keys.length)throw Error('Pendências duplicadas na resposta.');
 return d;
}
export function createPendingCenter({host,status,refresh,request,authorized,navigate}){
 let rev=0,state={category:'',priority:'',q:'',page:1};
 const n=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e;};
 const alive=r=>authorized()&&r===rev;
 const field=(label,e)=>{const l=n('label',label);e.setAttribute('aria-label',label);l.append(e);return l;};
 const select=(options,empty,value)=>{const s=n('select');s.append(n('option',empty));s.options[0].value='';for(const [k,label] of Object.entries(options)){const o=n('option',label);o.value=k;s.append(o);}s.value=value;return s;};
 const reset=()=>{rev++;state={category:'',priority:'',q:'',page:1};host.replaceChildren();host.hidden=true;refresh.disabled=false;status.textContent='Aguardando consulta.';};
 function render(d,r){
  host.replaceChildren();
  const notice=n('p','Somente leitura · vencimentos até 30 dias, atrasos e itens de conferência. Zero significa ausência de registros neste recorte; não confirma homologação. Nenhum aviso, cobrança, licença ou pagamento é criado automaticamente.','notice');
  const metrics=n('div',undefined,'metrics pending-metrics');for(const [label,value] of [['Total',d.total],['Vencidas',d.counts.overdue],['Vencem hoje',d.counts.today],['Próximas',d.counts.upcoming],['A conferir',d.counts.review]]){const a=n('article',undefined,'business-card');a.append(n('span',label),n('strong',value));metrics.append(a);}
  const filters=n('form',undefined,'filters finance-fields pending-filters'),cat=select(Object.fromEntries(Object.entries(categories).map(([k,v])=>[k,v+' ('+(d.category_counts[k]||0)+')'])),'Todas as áreas',state.category),priority=select(priorities,'Todas as prioridades',state.priority),search=n('input');search.type='search';search.maxLength=100;search.placeholder='Código, título ou motivo';search.value=state.q;
  const b=n('button','Filtrar','btn');b.type='submit';const clear=n('button','Limpar','btn light');clear.type='button';filters.append(field('Área',cat),field('Prioridade',priority),field('Buscar',search),b,clear);
  filters.addEventListener('submit',e=>{e.preventDefault();if(!alive(r))return;state={category:cat.value,priority:priority.value,q:search.value.trim(),page:1};load();});
  clear.addEventListener('click',()=>{if(!alive(r))return;state={category:'',priority:'',q:'',page:1};load();});
  const list=n('section',undefined,'pending-list');list.setAttribute('aria-label','Pendências');const meta=n('p',d.filtered_total+' item(ns) no filtro · posição em '+portalDate(d.as_of),'muted small');
  for(const row of d.items){const target=destination(row),article=n('article',undefined,'pending-row');const badge=n('span',priorities[row.priority],'pending-priority '+row.priority);
   const id=n('div',undefined,'pending-identity');id.append(n('strong',row.reference),n('span',categories[row.category],'muted small'));
   const text=n('div',undefined,'pending-description');text.append(n('strong',row.title),n('span',row.reason,'muted small'));
   const deadline=n('div',undefined,'pending-date');deadline.append(n('strong',row.due_on?portalDate(row.due_on):'Sem prazo'),n('span',row.amount===null?'':money(row.amount),'muted small'));
   const btn=n('button','Consultar','btn light');btn.type='button';btn.setAttribute('aria-label','Consultar '+row.reference+' · '+row.reason);btn.addEventListener('click',()=>{if(alive(r))navigate(target);});
   article.append(badge,id,text,deadline,btn);list.append(article);
  }
  if(!d.items.length)list.append(n('p',d.total?'Nenhuma pendência para os filtros selecionados.':'Nenhuma pendência identificada nas regras monitoradas.','muted'));
  const pager=n('div',undefined,'pending-pager'),prev=n('button','Anterior','btn light'),next=n('button','Próxima','btn light');prev.type=next.type='button';prev.disabled=state.page<=1;next.disabled=state.page*50>=d.filtered_total||state.page>=10000;prev.addEventListener('click',()=>{if(alive(r)&&!prev.disabled){state.page--;load();}});next.addEventListener('click',()=>{if(alive(r)&&!next.disabled){state.page++;load();}});pager.append(prev,n('span','Página '+state.page+' de '+Math.max(1,Math.ceil(d.filtered_total/50))),next);
  host.append(notice,metrics,filters,meta,list,pager);host.hidden=false;
 }
 async function load(){
  if(!authorized())return;
  const r=++rev,scope={...state};refresh.disabled=true;host.replaceChildren();host.hidden=true;status.textContent='Consultando pendências autorizadas…';
  try{const ctx=await request('/v1/context');if(!alive(r))return;if(ctx?.pending_center!==true)throw Error('Central de pendências restrita ao proprietário.');
   const d=validatePendingResponse(await request('/v1/pending-center?'+new URLSearchParams(scope)),scope.page);if(!alive(r))return;const lastPage=Math.max(1,Math.ceil(d.filtered_total/50));if(scope.page>lastPage){state.page=lastPage;return load();}render(d,r);status.textContent='Consulta concluída. '+d.total+' pendência(s) monitoradas.';
  }catch(e){if(alive(r))status.textContent=e.message;}finally{if(alive(r))refresh.disabled=false;}
 }
 refresh.addEventListener('click',()=>load());
 return {load,reset};
}
