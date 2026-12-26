import {portalDate,portalTimestamp} from './portal-display.js?v=119-r19';
import {commercialToday} from './commercial-retry.js?v=119-r19';
export async function renderNfsePreparation({host,request,active,focusId=null}){
 const n=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!==undefined)e.textContent=String(txt);if(cls)e.className=cls;return e;};
 const input=(name,type='text',max=100,required=true)=>{const e=n('input');e.name=name;e.type=type;e.required=required;if(type==='text')e.maxLength=max;return e;};
 const select=(name,items,optional=false)=>{const e=n('select');e.name=name;e.required=!optional;fill(e,items,optional);return e;};
 function fill(e,items,optional=false){e.replaceChildren();const p=n('option',optional?'Sem vínculo':'Selecione');p.value='';e.append(p);for(const [id,label] of items){const o=n('option',label);o.value=id;e.append(o);}}
 const field=(label,e)=>{const l=n('label',label);e.setAttribute('aria-label',label);l.append(e);return l;};
 const routeNames={national:'Emissor nacional (declarado)',municipal:'Sistema municipal (declarado)',unconfirmed:'Rota não confirmada'};
 const stateNames={draft:'Preparação interna',reviewed:'Revisão documental registrada',rejected:'Rejeitada',withdrawn:'Retirada'};
 const money=v=>{const [a,b='']=String(v).split('.');return 'R$ '+a.replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+b.padEnd(2,'0');};
 let busy=false;
 function form(parent,title,fields,path,transform=x=>x){
  const f=n('form',undefined,'corporate-box'),grid=n('div',undefined,'filters finance-fields'),actions=n('div',undefined,'marketing-actions'),confirm=input('confirmed','checkbox'),b=n('button','Registrar','btn'),message=n('p');b.type='submit';message.setAttribute('role','status');
  for(const [label,e] of fields)grid.append(field(label,e));actions.append(field('Confirmo os dados e entendo que não há emissão',confirm),b);f.append(n('h4',title),grid,actions,message);parent.append(f);
  let key=null,op=null;f.addEventListener('input',e=>{if(e.target!==confirm)confirm.checked=false;});f.addEventListener('submit',async e=>{e.preventDefault();if(!active()||busy||!confirm.checked)return;busy=true;b.disabled=true;try{const p=transform(Object.fromEntries(new FormData(f))),k=JSON.stringify(p);if(k!==key){key=k;op=crypto.randomUUID();}const r=await request(path,'POST',{...p,confirmed:true,request_id:op});if(!r?.item?.id||r.official_issuance!==false)throw Error('Registro não confirmado.');if(active())await renderNfsePreparation({host,request,active});}catch(e){if(active())message.textContent=e.message;}finally{busy=false;b.disabled=false;}});
  return f;
 }
 host.replaceChildren(n('h3','Preparação interna de NFS-e'),n('p','SEM VALOR FISCAL. Cadastro de dados e evidências para futura homologação. Não produz DPS/XML oficial, não calcula tributos e não envia documentos ao fisco.','notice'));
 const docs=n('p','Consulte os leiautes e APIs oficiais antes da homologação: ');for(const [label,url] of [['Produção','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual'],['Produção Restrita','https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/producao-restrita']]){const link=n('a',label);link.href=url;link.target='_blank';link.rel='noopener noreferrer';docs.append(link,document.createTextNode(' · '));}docs.append(document.createTextNode('Referências oficiais consultadas em 25/12/2026; leiaute 1.02 da NT 009 e 1.01 no período de transição.'));host.append(docs);
 const status=n('p','Consultando preparações...');status.setAttribute('role','status');host.append(status);
 try{
  const d=await request('/v1/fiscal-preparations');if(!active())return;if(d.official_issuance!==false||d.external_delivery!==false||![d.profiles,d.customers,d.contracts,d.evidence,d.items].every(Array.isArray))throw Error('Resposta fiscal inválida.');
  if(d.profiles.length&&d.customers.length){
   const profile=select('profile_id',d.profiles.map(x=>[x.id,x.company_name+' / '+x.establishment_name+' · '+portalDate(x.effective_on)+' · '+x.regime]));
   const customer=select('counterparty_id',[]),contract=select('contract_id',[],true);
   const update=()=>{const p=d.profiles.find(x=>x.id===profile.value),old=customer.value;fill(customer,d.customers.filter(x=>p&&x.id!==p.company_id).map(x=>[x.id,x.name]));customer.value=old;fill(contract,d.contracts.filter(x=>p&&x.seller_id===p.company_id&&x.customer_id===customer.value).map(x=>[x.id,'CT-'+x.code+' · '+x.title]),true);};
   profile.addEventListener('change',update);customer.addEventListener('change',()=>{const p=d.profiles.find(x=>x.id===profile.value);fill(contract,d.contracts.filter(x=>p&&x.seller_id===p.company_id&&x.customer_id===customer.value).map(x=>[x.id,'CT-'+x.code+' · '+x.title]),true);});
   const serviceDay=input('service_on','date');serviceDay.max=commercialToday();const gross=input('gross_amount','number');gross.min='0.01';gross.step='0.01';
   const route=select('provider_route',Object.entries(routeNames)),layout=select('layout_reference',[]);
   route.addEventListener('change',()=>fill(layout,route.value==='national'?[['1.02','1.02 — referência NT 009'],['1.01','1.01 — transição']]:route.value==='municipal'?[['municipal','Leiaute municipal documentado']]:route.value==='unconfirmed'?[['unconfirmed','Ainda não confirmado']]:[]));
   form(host,'Nova preparação (não é nota fiscal)',[['Perfil fiscal do prestador',profile],['Tomador cadastrado',customer],['Contrato de serviço (opcional)',contract],['Referência interna única',input('internal_reference')],['Data da prestação',serviceDay],['Código de serviço declarado',input('service_code','text',40)],['Descrição do serviço',input('description','text',1000)],['Valor bruto declarado (R$)',gross],['Rota documentada',route],['Leiaute de referência',layout],['Referência da fonte / município',input('source_reference','text',500)]],'/v1/fiscal-preparations',p=>({...p,contract_id:p.contract_id||null}));
  }else host.append(n('p','Cadastre um estabelecimento com perfil fiscal e um cliente ativo para preparar uma NFS-e.'));
  let focused=null;for(const x of d.items){const card=n('article',undefined,'business-card');card.append(n('h4',x.internal_reference+' · '+stateNames[x.status]),n('p',x.company_name+' / '+x.establishment_name+' → '+x.customer_name+' · '+portalDate(x.service_on)),n('p',x.service_code+' · '+x.description+' · '+money(x.gross_amount)),n('p',routeNames[x.provider_route]+' · leiaute '+x.layout_reference+' · '+x.source_reference),n('p','Perfil '+portalDate(x.profile_effective)+(x.contract_code?' · CT-'+x.contract_code:'')));
   if(!x.context_valid)card.append(n('p','Contexto alterado ou perfil fora da vigência. Não utilizar; retire e registre uma nova preparação.','notice'));
   if(x.status==='reviewed'&&x.context_valid)card.append(n('p','Revisão documental registrada para preparação. Ainda exige validação técnica do XML, certificado/autorização, parâmetros municipais e homologação. Não habilita emissão.'));
   for(const h of x.history||[])card.append(n('p','Revisão '+h.revision+' · '+stateNames[h.status]+' · '+portalTimestamp(h.created_at)+' · '+h.reason+(h.professional_reference?' · '+h.professional_reference:'')+(h.evidence_title?' · GED '+h.evidence_title+' v'+h.evidence_version:'')));
   if(x.status==='draft'){
    const available=d.evidence.filter(v=>v.company_id===x.company_id&&(!v.party_id||v.party_id===x.counterparty_id));
    if(x.provider_route!=='unconfirmed'&&x.context_valid&&available.length)form(card,'Registrar revisão documental', [['Evidência GED (versão exata)',select('evidence_version_id',available.map(v=>[v.id,'GED-'+v.code+' · '+v.title+' v'+v.version_no]))],['Referência do responsável / parecer',input('professional_reference','text',200)],['Justificativa da revisão',input('reason','text',500)]],'/v1/fiscal-preparations/'+x.id+'/review',p=>({...p,status:'reviewed',revision:x.revision+1}));
    else card.append(n('p','Revisão exige rota confirmada, contexto válido e evidência GED da mesma empresa.'));
    form(card,'Rejeitar preparação',[['Motivo',input('reason','text',500)]],'/v1/fiscal-preparations/'+x.id+'/review',p=>({...p,status:'rejected',revision:x.revision+1}));
   }
   if(['draft','reviewed'].includes(x.status))form(card,'Retirar preparação (preserva histórico)',[['Motivo',input('reason','text',500)]],'/v1/fiscal-preparations/'+x.id+'/withdraw',p=>({...p,revision:x.revision+1}));
   host.append(card);if(x.id===focusId)focused=card;
  }
  if(!d.items.length)host.append(n('p','Nenhuma preparação registrada.'));
  status.textContent=focusId&&!focused?'Preparação fora do recorte atual. Atualize a Central.':'Consulta concluída. '+d.items.length+' preparações internas (até 200); emissão oficial desabilitada.';if(focused)focused.scrollIntoView({block:'start'});
 }catch(e){if(active())status.textContent=e.message;}
}
