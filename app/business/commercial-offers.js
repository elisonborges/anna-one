import {portalDate,portalTimestamp} from './portal-display.js?v=119-r20';
import {commercialToday} from './commercial-retry.js?v=119-r20';
export function createOffersPanel({host,status,refresh,request,authorized}){
 let rev=0,seller='',busy=false;
 const n=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!==undefined)e.textContent=String(txt);if(cls)e.className=cls;return e;};
 const field=(label,e)=>{const x=n('label',label);x.append(e);e.setAttribute('aria-label',label);return x;};
 const input=(name,type='text',max=150)=>{const e=n('input');e.name=name;e.type=type;e.required=true;if(type==='text')e.maxLength=max;return e;};
 const select=(name,options,optional=false)=>{const e=n('select');e.name=name;e.required=!optional;const p=n('option',optional?'Sem vínculo':'Selecione');p.value='';e.append(p);for(const [id,label] of options){const o=n('option',label);o.value=id;e.append(o);}return e;};
 const num=(name,min,max,value)=>{const e=input(name,'number');e.min=min;e.max=max;e.step=1;e.value=value;return e;};
 const alive=r=>r===rev&&authorized();
 function reset(){rev++;seller='';host.replaceChildren();host.hidden=true;refresh.disabled=false;status.textContent='Aguardando consulta.';}
 function form(parent,title,fields,path,transform,extra){
  const r=rev,f=n('form',undefined,'corporate-box'),grid=n('div',undefined,'filters finance-fields'),confirm=input('confirmed','checkbox'),b=n('button','Registrar','btn'),msg=n('p');
  b.type='submit';msg.setAttribute('role','status');for(const [label,e] of fields)grid.append(field(label,e));
  f.append(n('h4',title),grid);if(extra)f.append(extra);const actions=n('div',undefined,'marketing-actions');actions.append(field('Confirmo o registro',confirm),b);f.append(actions,msg);parent.append(f);
  let op,key;f.addEventListener('input',e=>{if(e.target!==confirm)confirm.checked=false;});
  f.addEventListener('submit',async e=>{e.preventDefault();if(!alive(r)||busy||!confirm.checked)return;busy=true;b.disabled=true;
   try{const data=transform(Object.fromEntries(new FormData(f)));const k=JSON.stringify(data);if(k!==key){key=k;op=crypto.randomUUID();}const result=await request(path,'POST',{...data,confirmed:true,request_id:op});if(!result?.item)throw Error('Registro não confirmado.');if(alive(r)){if(result.item.proposal_code){msg.textContent='Proposta '+result.item.proposal_code+' · R$ '+result.item.total+' · continue em Propostas comerciais.';b.disabled=true;confirm.checked=false;}else await load();}}
   catch(e){if(alive(r))msg.textContent=e.message;}finally{busy=false;b.disabled=false;}
  });return f;
 }
 async function load(focus=null){
  if(!authorized())return;const r=++rev;refresh.disabled=true;host.replaceChildren();host.hidden=true;status.textContent='Consultando catálogo...';
  try{
   const ctx=await request('/v1/context');if(!alive(r))return;if(ctx?.commercial_offers!==true)throw Error('Área restrita ao proprietário.');
   const base=await request('/v1/commercial-offers');if(!alive(r))return;
   if(focus?.company_id){if(!base.companies.some(x=>x.id===focus.company_id))throw Error('Empresa da pendência indisponível. Atualize a Central.');seller=focus.company_id;}if(!base.companies.some(x=>x.id===seller))seller=base.companies[0]?.id||'';
   if(!seller){host.append(n('p','Cadastre uma empresa ativa.'));host.hidden=false;status.textContent='Nenhuma empresa disponível.';return;}
   const company=select('seller',base.companies.map(x=>[x.id,x.name]));company.value=seller;company.addEventListener('change',()=>{seller=company.value;load();});const bar=n('div',undefined,'filters finance-fields');bar.append(field('Empresa',company));host.append(bar);
   const d=await request('/v1/commercial-offers?seller='+encodeURIComponent(seller));if(!alive(r))return;if(!d.allowed)throw Error('Empresa indisponível.');
   let modules=[];try{const m=await request('/v1/commercial-offers/modules');modules=m.items||[];}catch{if(alive(r))host.append(n('p','Master indisponível: vínculo de módulo desabilitado.'));}if(!alive(r))return;
   const parties=await request('/v1/parties');if(!alive(r))return;const customers=(parties.items||[]).filter(x=>x.status==='active'&&x.id!==seller&&Array.isArray(x.roles)&&x.roles.includes('customer'));host.append(n('p','Contratação gera proposta com preços congelados. Aprovação e pedido seguem o fluxo comercial existente. Não cobra nem concede licença. Desconto: 1000 = 10%.'));
   if(d.lists.length&&d.prices.length){
    const list=select('list_id',d.lists.map(x=>[x.id,x.name])),kind=select('kind',[['plan','Plano'],['bundle','Combo']]),items=n('div'),rows=[];
    const update=()=>{for(const row of rows){const old=row.price.value;row.price.replaceChildren();const p=n('option','Selecione o preço');p.value='';row.price.append(p);d.prices.forEach((x,i)=>{if(x.list_id!==list.value)return;const o=n('option',x.name+' · R$ '+x.unit_price+' · '+portalDate(x.price_from)+' a '+(x.valid_until?portalDate(x.valid_until):'aberto'));o.value=String(i);row.price.append(o);});row.price.value=old;row.module.disabled=!(row.price.value!==''&&d.prices[Number(row.price.value)]?.kind==='license');if(row.module.disabled)row.module.value='';}};
    const addButton=n('button','Adicionar item','btn light');addButton.type='button';
    const add=()=>{if(rows.length>=20)return;const box=n('div',undefined,'filters'),price=select('item',[]),quantity=num('quantity',1,1000000,1),module=select('module',modules.map(x=>[x.id,x.name]),true),del=n('button','Remover item','btn light');del.type='button';const row={price,quantity,module};rows.push(row);price.addEventListener('change',update);del.addEventListener('click',()=>{if(rows.length<=1)return;rows.splice(rows.indexOf(row),1);box.remove();items.dispatchEvent(new Event('input',{bubbles:true}));});box.append(field('Item e preço',price),field('Quantidade por oferta',quantity),field('Módulo Master (licença)',module),del);items.insertBefore(box,addButton);update();};
    addButton.addEventListener('click',()=>{add();items.dispatchEvent(new Event('input',{bubbles:true}));});items.append(addButton);list.addEventListener('change',()=>{for(const row of rows)row.price.value='';update();});add();
    form(host,'Nova oferta',[['Código',input('code','text',40)],['Nome',input('name')],['Tipo',kind],['Tabela de preços',list],['Escopo',select('scope_unit',[['unit','Unidade'],['seat','Usuário'],['device','Dispositivo'],['institution','Instituição'],['screen','Tela']])],['Quantidade mínima',num('min_quantity',1,1000000,1)],['Quantidade máxima',num('max_quantity',1,1000000,1)],['Início',input('valid_from','date')],['Fim',input('valid_until','date')],['Desconto (pontos-base)',num('discount_bp',0,10000,0)]],'/v1/commercial-offers',v=>{const {code,name,kind,list_id,scope_unit,valid_from,valid_until}=v;return {seller_id:seller,code,name,kind,list_id,scope_unit,valid_from,valid_until,min_quantity:Number(v.min_quantity),max_quantity:Number(v.max_quantity),discount_bp:Number(v.discount_bp),items:rows.map(row=>{const p=d.prices[Number(row.price.value)];if(row.price.value===''||!p||p.list_id!==list.value)throw Error('Selecione os preços.');return {item_id:p.item_id,price_from:p.price_from,quantity:Number(row.quantity.value),module_id:row.module.value||null};})};},items);
   }else host.append(n('p','Cadastre itens e preços antes de criar ofertas.'));
   for(const o of d.offers){const card=n('article',undefined,'business-card');card.append(n('h3',o.code+' · '+o.name),n('p',(o.revoked?'Revogada':o.kind==='plan'?'Plano':'Combo')+' · '+portalDate(o.valid_from)+' a '+portalDate(o.valid_until)+' · '+o.min_quantity+'–'+o.max_quantity+' · '+o.discount_bp/100+'% desconto'));
    for(const x of o.items)card.append(n('p',x.quantity+' × '+x.name+' · R$ '+x.unit_price+(x.module_code?' · '+x.module_code:'')));
    for(const p of o.promotions)card.append(n('p',p.code+' · '+(p.kind==='courtesy'?'Cortesia':'Cupom')+' · '+p.discount_bp/100+'% · '+portalDate(p.valid_from)+' a '+portalDate(p.valid_until)+' · '+p.reason));
    if(!o.revoked){
     if(customers.length)form(card,'Gerar proposta de contratação',[['Cliente',select('customer_id',customers.map(x=>[x.id,x.legal_name]))],['Quantidade',num('quantity',o.min_quantity,o.max_quantity,o.min_quantity)],['Cupom ou cortesia',select('coupon',o.promotions.map(p=>[p.code,p.code+' · '+p.discount_bp/100+'%']),true)]],'/v1/commercial-offers/'+o.id+'/contract',v=>({customer_id:v.customer_id,quantity:Number(v.quantity),coupon:v.coupon||''}));
     form(card,'Nova promoção',[['Código',input('code','text',40)],['Tipo',select('kind',[['coupon','Cupom'],['courtesy','Cortesia']])],['Desconto (10000 = 100%)',num('discount_bp',1,10000,1000)],['Início',input('valid_from','date')],['Fim',input('valid_until','date')],['Justificativa',input('reason','text',300)]],'/v1/commercial-offers/'+o.id+'/promotions',v=>({code:v.code,kind:v.kind,discount_bp:Number(v.discount_bp),valid_from:v.valid_from,valid_until:v.valid_until,reason:v.reason}));
     form(card,'Revogar oferta',[['Justificativa',input('reason','text',300)]],'/v1/commercial-offers/'+o.id+'/revoke',v=>({reason:v.reason}));
    }host.append(card);
   }
   const checkout=n('section',undefined,'business-card');checkout.append(n('h3','Checkout InfinitePay'),n('p','Link emitido, confirmação do provedor e conciliação do extrato são etapas distintas. Nenhuma ativa licença automaticamente.'));host.append(checkout);
   const pay=await request('/v1/infinitepay-checkouts?seller='+encodeURIComponent(seller));if(!alive(r))return;
   const br=c=>{const v=String(c??'0').padStart(3,'0');return 'R$ '+v.slice(0,-2).replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+v.slice(-2);};
   const decimal=c=>{const v=String(c??'0').padStart(3,'0');return v.slice(0,-2)+'.'+v.slice(-2);};
   const amount=(name,c)=>{const e=input(name,'number');e.min='0';e.max='90071992547409.91';e.step='0.01';e.value=decimal(c);return e;};
   const cents=v=>{if(typeof v!=='string'||!/^\d{1,14}(?:[.,]\d{1,2})?$/.test(v))throw Error('Valor inválido. Informe até duas casas decimais.');const [a,b='']=v.replace(',','.').split('.'),n=Number(BigInt(a)*100n+BigInt(b.padEnd(2,'0')));if(!Number.isSafeInteger(n))throw Error('Valor fora do limite.');return n;};
   if(!pay.configured)checkout.append(n('p','Integração aguardando configuração segura para esta empresa.'));
   if(!pay.create_enabled)checkout.append(n('p','Geração de links reais desabilitada até homologação do lojista. Links já emitidos não são cancelados por esta pausa.'));
   let focusedOrder=null;for(const order of pay.items||[]){const card=n('article',undefined,'corporate-box');card.append(n('p','Pedido '+order.code+' · '+order.title+' · R$ '+String(order.total).replace('.',',')));
    if(order.checkout_url){const link=n('a','Abrir link InfinitePay');const expired=Date.parse(order.expires_at)<=Date.now();try{const u=new URL(order.checkout_url);if(!expired&&!order.confirmation_id&&u.protocol==='https:'&&u.hostname==='checkout.infinitepay.com.br'&&!u.username&&!u.password&&!u.port){link.href=u.href;link.target='_blank';link.rel='noopener noreferrer';card.append(link);}}catch{}card.append(n('p',(expired?'Link expirado em ':'Link emitido · expira em ')+portalTimestamp(order.expires_at)));}
    else if(order.checkout_id)card.append(n('p','Tentativa reservada; resultado incerto. Confira no provedor; não repita.'));
    else if(pay.create_enabled)form(card,'Gerar link de pagamento',[],'/v1/infinitepay-checkouts/'+order.id,()=>({}));
    else card.append(n('p','Aguardando liberação da geração de links.'));
    if(pay.configured&&order.checkout_id&&order.checkout_url&&!order.confirmation_id)form(card,'Verificar pagamento',[['NSU da transação',input('transaction_nsu','text',200)],['Slug da fatura',input('slug','text',200)]],'/v1/infinitepay-checkouts/'+order.checkout_id+'/confirm',v=>({transaction_nsu:v.transaction_nsu,slug:v.slug}));
    if(order.confirmation_id){card.append(n('p','Pagamento confirmado · '+(order.method==='pix'?'Pix':'Cartão')+' · '+br(order.paid_cents)+' pagos pelo cliente. Bruto do pedido: '+br(order.confirmed_cents)+'. Não equivale a liquidação bancária.'));
     if(order.reconciliation_id)card.append(n('p',(order.reconciliation_reversed?'Baixa estornada · conciliação histórica, exige revisão':'Extrato conciliado em '+portalDate(order.settled_on))+' · taxa '+br(order.fee_cents)+' · líquido '+br(order.net_cents)+'.'));
     else if(order.installment_id){
      const choice=select('installment_id',[[order.installment_id,'CT-'+order.contract_code+' · FIN-'+order.obligation_code+' · '+order.receivable_title+' · '+portalDate(order.receivable_due_on)]]);choice.value=order.installment_id;
      const date=input('settled_on','date');date.max=commercialToday();const fee=amount('fee','0'),net=amount('net',order.confirmed_cents);
      const formEl=form(card,'Conciliar com recebível do contrato (conferir extrato)',[['Recebível vinculado',choice],['Taxa do vendedor (R$)',fee],['Líquido do extrato (R$)',net],['Data da liquidação',date],['Referência do extrato',input('reference','text',200)]],'/v1/infinitepay-checkouts/'+order.confirmation_id+'/reconcile',v=>{const fee_cents=cents(v.fee),net_cents=cents(v.net),gross_cents=Number(order.confirmed_cents);if(net_cents<=0||gross_cents-fee_cents!==net_cents)throw Error('Bruto menos taxa deve corresponder ao líquido do extrato.');return {installment_id:v.installment_id,gross_cents,fee_cents,net_cents,settled_on:v.settled_on,reference:v.reference};});
      formEl.insertBefore(n('p','Bruto: '+br(order.confirmed_cents)+'. A taxa não é a diferença entre o valor pago pelo cliente e o pedido. O caixa será reconhecido pelo líquido; conta bancária requer vínculo explícito.'),formEl.querySelector('.marketing-actions'));
     }else card.append(n('p','Não há recebível integral elegível do contrato deste pedido. Confira o contrato, sua revisão e a parcela única; não selecione recebível avulso.'));
    }
    checkout.append(card);if(order.id===focus?.target_id)focusedOrder=card;
   }
   if(!pay.items?.length)checkout.append(n('p','Nenhum pedido elegível ou checkout registrado nesta empresa.'));
   const integration=n('section',undefined,'corporate-box'),check=n('button','Consultar integração do piloto','btn light'),resultBox=n('div');
   check.type='button';integration.append(n('h3','Business → Master → Connect → Display'),n('p','Consulta protegida da AnnA One. Não habilita módulos nem envia eventos.'),check,resultBox);host.append(integration);
   check.addEventListener('click',async()=>{if(!alive(r)||check.disabled)return;check.disabled=true;resultBox.replaceChildren(n('p','Consultando...'));try{const x=await request('/v1/connect/display/v1?seller='+encodeURIComponent(seller)+'&institution=2a17b944-5d32-426a-b73d-8ae2a870db86');if(!alive(r))return;if(x.authoritative_access!=='master'||x.automatic_external_delivery!==false||![x.catalog,x.orders,x.rights,x.events].every(Array.isArray))throw Error('Resposta não confirmada.');const grid=n('div',undefined,'metrics');for(const [label,value] of [['Ofertas',x.catalog.length],['Pedidos',x.orders.length],['Origens comerciais',x.rights.length],['Eventos locais',x.events.length]]){const box=n('div',undefined,'business-card');box.append(n('small',label),n('strong',value));grid.append(box);}resultBox.replaceChildren(grid,n('p','Recorte consultivo do piloto. Decisões e permissões continuam no Master; nenhum envio externo confirmado.'));}catch(e){if(alive(r))resultBox.replaceChildren(n('p',e.message));}finally{check.disabled=false;}});
   const rights=n('section',undefined,'business-card');rights.append(n('h3','Direitos comerciais e Master'),n('p','Piloto exclusivo AnnA One · AnnA Display. Cada origem exige decisão própria do Master; autorização individual e demais módulos permanecem separados.'));host.append(rights);
   try{
    const candidates=await request('/v1/commercial-entitlements?candidates=1&seller='+encodeURIComponent(seller));if(!alive(r))return;
    const options=(candidates.items||[]).filter(x=>x.module_code==='anna-display'&&modules.some(m=>m.id===x.module_id));
    if(options.length){
     const choice=select('candidate',options.map((x,i)=>[String(i),x.contract_code+' · '+x.customer_name+' · '+x.item_name+' · '+x.module_code+' · instituição '+x.institution_id]));
     form(rights,'Registrar direito comercial institucional',[['Contrato, item e beneficiário',choice]],'/v1/commercial-entitlements',v=>{if(v.candidate===''||!options[Number(v.candidate)])throw Error('Selecione um beneficiário.');const x=options[Number(v.candidate)];return {contract_id:x.contract_id,line_id:x.line_id,institution_id:x.institution_id,module_id:x.module_id,quantity:1};});
     rights.append(n('p','O registro cria direito e alocação comercial; a revisão Master permanece pendente. Não altera permissões nem gera cobrança.'));
    }else rights.append(n('p','Nenhum candidato institucional elegível para registro nesta empresa.'));
   }catch(e){if(alive(r))rights.append(n('p','Candidatos indisponíveis: '+e.message));}
   try{
    const candidates=await request('/v1/commercial-entitlements?candidates=1&scope=screen&seller='+encodeURIComponent(seller));if(!alive(r))return;
    const options=(candidates.items||[]).filter(x=>x.module_code==='anna-display'&&modules.some(m=>m.id===x.module_id));
    if(options.length){
     const choice=select('candidate',options.map((x,i)=>[String(i),x.contract_code+' · '+x.customer_name+' · '+x.item_name+' · instituição '+x.institution_id]));
     form(rights,'Registrar licença por tela Display',[['Contrato e instituição',choice],['UUID do canal',input('channel_id','text',36)],['UUID da tela',input('screen_id','text',36)]],'/v1/commercial-entitlements',v=>{if(v.candidate===''||!options[Number(v.candidate)])throw Error('Selecione a origem comercial.');const x=options[Number(v.candidate)];return {scope:'screen',contract_id:x.contract_id,line_id:x.line_id,institution_id:x.institution_id,module_id:x.module_id,channel_id:v.channel_id.trim(),screen_id:v.screen_id.trim(),quantity:1};});
     rights.append(n('p','A tela precisa existir no canal e na instituição informados. Cada alocação consome uma unidade do contrato; a ativação depende de revisão Master.'));
    }else rights.append(n('p','Nenhum candidato por tela elegível nesta empresa.'));
   }catch(e){if(alive(r))rights.append(n('p','Licenças por tela indisponíveis: '+e.message));}
   try{const result=await request('/v1/commercial-entitlements');if(!alive(r))return;const labels={eligible:'Elegível',source_active:'Origem comercial aprovada e vigente',master_pending:'Aguardando decisão Master',master_revoked:'Origem revogada pelo Master',master_unverified:'Master não confirmado',master_blocked:'Master bloqueado',revoked:'Revogado',contract_blocked:'Contrato bloqueado',scheduled:'Agendado',expired:'Expirado',capacity_blocked:'Capacidade excedida',institution_unlinked:'Instituição sem vínculo',legacy_review:'Contrato legado: revisão',offer_mismatch:'Divergência da oferta',courtesy_review:'Cortesia não comprovada',payment_pending:'Pagamento pendente',screen_review:'Consulte a origem exata no Master'};
   for(const x of result.items||[])rights.append(n('p',x.item_name+' · contrato '+x.contract_code+' · '+x.module_code+' · '+x.quantity+' · '+(labels[x.state]||'Não confirmado')+(x.manual_enabled?' · liberação manual também existente (independente)':'')));
   const institutions=[...new Set((result.items||[]).filter(x=>x.module_code==='anna-display').map(x=>x.institution_id))].slice(0,10);
   if(institutions.length){
    const chooser=select('master_institution',institutions.map(id=>[id,id])),review=n('div'),button=n('button','Consultar origens no Master','btn light');button.type='button';
    rights.append(field('Instituição para revisão Master',chooser),button,review);
    button.addEventListener('click',async()=>{if(!alive(r)||!chooser.value||busy)return;button.disabled=true;review.replaceChildren(n('p','Consultando origens...'));try{
     const institution=chooser.value,path='/v1/commercial-entitlements?master_institution='+encodeURIComponent(institution),sources=await request(path);if(!alive(r))return;review.replaceChildren();
     for(const source of sources.items||[]){const card=n('article',undefined,'corporate-box');const label=(result.items||[]).find(x=>x.allocation_id===source.allocation_id);
      card.append(n('p',(label?.item_name||source.module_code)+' · origem '+source.allocation_id+(source.scope_kind==='screen'?' · canal '+source.channel_id+' · tela '+source.screen_id:'')),n('p','Comercial: '+(source.active?'Origem vigente':source.last_action==='revoke'?'Origem revogada':source.eligible?'Elegível, aguardando decisão':'Inelegível')+' · Manual: '+(source.manual_enabled?'Habilitada':'Não habilitada')+' · última decisão: '+(source.last_action||'nenhuma')));
      const choices=[];if(source.eligible&&source.last_action!=='approve')choices.push(['approve','Aprovar esta origem']);if(source.last_action==='approve')choices.push(['revoke','Revogar apenas esta origem']);
      if(choices.length)form(card,'Decisão Master',[['Ação',select('action',choices)],['Justificativa',input('reason','text',300)]],path,v=>({allocation_id:source.allocation_id,action:v.action,reason:v.reason}));
      review.append(card);
     }if(!sources.items?.length)review.append(n('p','Nenhuma origem comercial disponível.'));
    }catch(e){if(alive(r))review.replaceChildren(n('p',e.message));}finally{if(alive(r))button.disabled=false;}});
   }
   if(!result.items?.length)rights.append(n('p','Nenhuma alocação institucional vinculada a módulo.'));}catch{if(alive(r))rights.append(n('p','Consulta Master indisponível.'));}
   host.hidden=false;status.textContent=focus?.target_id&&!focusedOrder?'Pedido fora do recorte atual. Atualize a Central de pendências.':'Até 200 ofertas e tabelas, 1.000 preços e 100 promoções por oferta.';if(focusedOrder)focusedOrder.scrollIntoView({block:'start'});
  }catch(e){if(alive(r)){host.replaceChildren();host.hidden=true;status.textContent=e.message;}}finally{if(alive(r))refresh.disabled=false;}
 }
 refresh.addEventListener('click',load);return {load,reset};
}
