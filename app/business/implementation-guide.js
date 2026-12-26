import {portalDate} from './portal-display.js?v=119-r20';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const keys=['establishments','matrices','institutional_links','price_lists','priced_items','proposals','orders','current_contracts','contract_receivables','current_rights','reconciliations','fiscal_profiles','accounting_grants'];
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
export function validateGuide(d,company=null){
 if(d?.schema_version!==1||d.read_only!==true||d.automatic_actions!==false||d.authorized_scope!==true||d.scope_valid!==true||!date(d.as_of)||!Array.isArray(d.companies)||d.companies.some(c=>!uuid(c.id)||typeof c.name!=='string'||!c.name.trim()||c.name.length>200)||new Set(d.companies.map(c=>c.id)).size!==d.companies.length||!d.shared||!integer(d.shared.catalog_items)||!integer(d.shared.customers))throw Error('Resposta de implantação não confirmada.');
 if(d.selected_id!==null&&(!uuid(d.selected_id)||!d.companies.some(c=>c.id===d.selected_id)))throw Error('Empresa da implantação não confirmada.');
 if((company!==null&&d.selected_id!==company)||(company===null&&d.selected_id!==(d.companies.length===1?d.companies[0].id:null)))throw Error('Seleção de empresa não confirmada.');
 if(d.selected_id===null?d.evidence!==null:(!d.evidence||keys.some(k=>!integer(d.evidence[k]))||d.evidence.matrices>d.evidence.establishments||d.evidence.fiscal_profiles>d.evidence.establishments))throw Error('Evidências de implantação não confirmadas.');
 return d;
}
export function guideSteps(d){
 const e=d.evidence,s=d.shared;
 // Evidence is not approval; institutional links, fiscal, payment and rights depend on the business model.
 return [
  {title:'Empresa própria',description:'Cadastre a pessoa jurídica e classifique como empresa própria. O cadastro da organização e dos usuários começa no Portal AnnA One.',view:'registry',status:d.selected_id?'recorded':d.companies.length?'select':'missing',evidence:d.selected_id?'Empresa ativa selecionada':d.companies.length+' empresa(s) ativa(s)'},
  {title:'Matriz e estabelecimentos',description:'Confira CNPJ, matriz, filiais e dados de cadastro. Não invente dados empresariais.',view:'registry',status:e?(e.matrices>0?'recorded':'missing'):'select',evidence:e?e.matrices+' matriz · '+e.establishments+' estabelecimento(s) ativo(s)':'Selecione a empresa'},
  {title:'Organização e permissões',description:'Vínculo institucional quando aplicável. Confira instituição ativa e liberação no Master; nenhum acesso é concedido pelo assistente.',view:'links',status:e?'review':'select',evidence:e?e.institutional_links+' vínculo(s) vigente(s) registrado(s)':'Selecione a empresa'},
  {title:'Clientes e catálogo',description:'Cadastre clientes e itens comerciais no ambiente compartilhado; confira dados antes de ofertar.',view:s.customers===0?'registry':'catalog',status:s.customers>0&&s.catalog_items>0?'recorded':'missing',evidence:s.customers+' cliente(s) · '+s.catalog_items+' item(ns) ativo(s) no ambiente'},
  {title:'Preços vigentes',description:'Crie uma tabela para a empresa selecionada e registre preços válidos para itens ativos.',view:'prices',status:e?(e.priced_items>0?'recorded':'missing'):'select',evidence:e?e.price_lists+' tabela(s) · '+e.priced_items+' item(ns) com preço vigente':'Selecione a empresa'},
  {title:'Proposta e pedido',description:'Monte a proposta, revise, aprove, registre o aceite e converta em pedido. Nenhuma proposta é criada aqui.',view:'proposals',status:e?(e.orders>0?'recorded':e.proposals>0?'progress':'missing'):'select',evidence:e?e.proposals+' proposta(s) · '+e.orders+' pedido(s) registrado(s)':'Selecione a empresa'},
  {title:'Contrato',description:'Quando aplicável, registre o contrato e a assinatura, confira vigência e aprovação. Registro não equivale a validação jurídica.',view:'contracts',status:e?'review':'select',evidence:e?e.current_contracts+' contrato(s) assinado(s)/ativo(s) vigente(s)':'Selecione a empresa'},
  {title:'Financeiro e pagamento',description:'Se houver valor a receber, vincule a obrigação ao contrato. Checkout e conciliação exigem autorização e conferência; cortesia não gera cobrança.',view:'finance',status:e?'review':'select',evidence:e?e.contract_receivables+' recebível(is) vinculado(s) · '+e.reconciliations+' conciliação(ões) InfinitePay não estornada(s)':'Selecione a empresa'},
  {title:'Licenças e Master',description:'Somente para produtos licenciados: registre os direitos, revise a concessão no Master. Direito comercial não significa acesso liberado.',view:'licenses',status:e?'review':'select',evidence:e?e.current_rights+' direito(s) vigente(s) registrado(s)':'Selecione a empresa'},
  {title:'Fiscal e Central Contábil',description:'Confira cadastro fiscal e autorização individual do contador, conforme o negócio. Parecer profissional e homologação são indispensáveis para operações oficiais.',view:'fiscal-registry',status:e?'review':'select',evidence:e?e.fiscal_profiles+' estabelecimento(s) com cadastro fiscal · '+e.accounting_grants+' concessão(ões) vigentes de contador':'Selecione a empresa'}
 ];
}
const labels={recorded:'Registro encontrado',missing:'A configurar',select:'Selecione empresa',progress:'Em andamento',review:'Conferência necessária'};
const allowed=new Set(['registry','links','catalog','prices','proposals','contracts','finance','licenses','fiscal-registry','cashflow','portal-grants','commercial-offers']);
export function createImplementationGuide({host,status,refresh,request,authorized,navigate}){
 let rev=0,company=null;
 const n=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e;};
 const alive=r=>authorized()&&r===rev;
 const reset=()=>{rev++;company=null;host.replaceChildren();host.hidden=true;refresh.disabled=false;status.textContent='Aguardando consulta.';};
 function render(d,r){
  host.replaceChildren();
  const notice=n('p','Guia somente leitura. Mostra evidências de cadastro, não homologação. Nenhum dado, pagamento, documento fiscal ou acesso é criado automaticamente.','notice');
  const bar=n('div',undefined,'guide-scope'),label=n('label','Empresa própria');
  const select=n('select');select.setAttribute('aria-label','Empresa própria');
  const blank=n('option',d.companies.length?'Selecione uma empresa':'Nenhuma empresa própria ativa cadastrada');blank.value='';blank.disabled=true;select.append(blank);
  for(const c of d.companies){const o=n('option',c.name);o.value=c.id;select.append(o);}select.value=d.selected_id||'';select.disabled=!d.companies.length;label.append(select);select.addEventListener('change',()=>{if(alive(r)){company=select.value;load();}});bar.append(label,n('p','Posição em '+portalDate(d.as_of)+' · '+d.companies.length+' empresa(s) ativa(s)','muted small'));
  const steps=guideSteps(d),first=steps.find(x=>x.status==='missing'||x.status==='select'||x.status==='progress');
  const next=n('div',undefined,'guide-next');next.append(n('strong',first?'Próximo passo: '+first.title:'Revise as etapas aplicáveis e solicite homologação.'),n('span',first?first.description:'Todos os registros de base consultados foram encontrados. Isso não confirma prontidão fiscal, financeira ou operacional.','muted small'));
  const list=n('section',undefined,'guide-list');list.setAttribute('aria-label','Roteiro de implantação');
  for(const [i,s] of steps.entries()){
   const row=n('article',undefined,'guide-row'),num=n('span',String(i+1).padStart(2,'0'),'guide-number'),content=n('div',undefined,'guide-description'),badge=n('span',labels[s.status],'guide-badge '+s.status),ev=n('span',s.evidence,'muted small'),details=n('div',undefined,'guide-details');
   content.append(n('strong',s.title),n('span',s.description,'muted small'));details.append(badge,ev);
   const button=n('button','Abrir área','btn light');button.type='button';button.setAttribute('aria-label','Abrir área: '+s.title);button.addEventListener('click',()=>{if(alive(r)&&allowed.has(s.view))navigate(s.view);});
   row.append(num,content,details,button);list.append(row);
  }
  host.append(notice,bar,next,list);
  const extra=n('div',undefined,'guide-extra');for(const [title,view] of [['Conferir checkout','commercial-offers'],['Ver fluxo de caixa','cashflow'],['Concessões de portal','portal-grants']]){const b=n('button',title,'btn light');b.type='button';b.addEventListener('click',()=>{if(alive(r)&&allowed.has(view))navigate(view);});extra.append(b);}host.append(extra,n('p','Os atalhos abrem as áreas existentes. Selecione e confira a empresa novamente antes de salvar qualquer alteração.','muted small'));host.hidden=false;
 }
 async function load(){
  if(!authorized())return;const r=++rev,chosen=company;refresh.disabled=true;host.replaceChildren();host.hidden=true;status.textContent='Consultando registros de implantação…';
  try{const ctx=await request('/v1/context');if(!alive(r))return;if(ctx?.implementation_guide!==true)throw Error('Assistente de implantação restrito ao proprietário.');
   const path='/v1/implementation-guide'+(chosen?'?'+new URLSearchParams({company:chosen}):'');const d=validateGuide(await request(path),chosen);if(!alive(r))return;render(d,r);status.textContent='Consulta concluída. '+(d.selected_id?'Roteiro da empresa selecionada.':d.companies.length?'Selecione a empresa para continuar.':'Cadastre uma empresa própria para iniciar.');
  }catch(e){if(alive(r)){company=null;status.textContent=e.message;}}finally{if(alive(r))refresh.disabled=false;}
 }
 refresh.addEventListener('click',()=>load());return {load,reset};
}
