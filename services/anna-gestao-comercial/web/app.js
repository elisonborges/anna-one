'use strict';
const $=id=>document.getElementById(id),money=x=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(x/100),qty=x=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:3}).format(x/1000),labels={dinheiro:'Dinheiro',pix_manual:'Pix informado',debito_manual:'Débito informado',credito_manual:'Crédito informado',fiado:'Fiado / a receber'};
const PREVIEW=/^\/services\/anna-gestao-comercial\/web\/(?:index\.html)?$/.test(location.pathname);
const previewModule=PREVIEW?import('./preview-api.mjs'):null,weightLabelModule=import('./weighted-label.mjs');
const pendingStorage=PREVIEW?sessionStorage:localStorage,pendingKey=PREVIEW?'anna.gc.preview.pending':'anna.gc.pending';
let token=PREVIEW?null:(new URLSearchParams(location.hash.slice(1)).get('acesso')||sessionStorage.getItem('anna.gc.pilot.token'));if(token){sessionStorage.setItem('anna.gc.pilot.token',token);history.replaceState(null,'',location.pathname)}
if(!PREVIEW)window.addEventListener('hashchange',()=>{const value=new URLSearchParams(location.hash.slice(1)).get('acesso');if(value){sessionStorage.setItem('anna.gc.pilot.token',value);history.replaceState(null,'',location.pathname);location.reload()}});
let brandDraft=null,brandSeq=0,weightPick=null,quoteLink=null,creditPayPick=null,creditPayOptions=new Map(),creditPaySeq=0;
let state,cart=new Map(),purchaseCart=new Map(),picked=null,busy=false,pending=null,searchSeq=0,purchaseSeq=0,lastReport=null,lastId=null,browse=false,scanBusy=false;
try{const raw=pendingStorage.getItem(pendingKey);if(raw)pending=JSON.parse(raw)}catch{}
function persistPending(){if(pending){pendingStorage.setItem(pendingKey,JSON.stringify(pending));$('retry').hidden=false}else{pendingStorage.removeItem(pendingKey);$('retry').hidden=true}}
function number(v,precision=2){const s=String(v).trim().replace(',','.');if(!new RegExp('^-?\\d+(\\.\\d{1,'+precision+'})?$').test(s))throw Error('Informe um número válido.');const n=Math.round(Number(s)*10**precision);if(!Number.isSafeInteger(n))throw Error('Número muito grande.');return n}
const text=(n,s)=>{n.textContent=s;return n},el=(tag,s,cl)=>{let n=document.createElement(tag);if(s!==undefined)n.textContent=s;if(cl)n.className=cl;return n},feedback=s=>{text($('feedback'),s);if($('payment-dialog').open)text($('payment-feedback'),s)};
async function api(path,body){if(PREVIEW){try{return await (await previewModule).request(path,body)}catch(e){if(e.unauthorized)showLogin(e.message);throw e}}let r;try{r=await fetch('/api/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+(token||''),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})})}catch(e){throw Object.assign(Error('Sem comunicação local. Nenhuma conclusão confirmada; repita a mesma operação.'),{uncertain:true})}let d;try{d=await r.json()}catch(e){throw Object.assign(Error('Resposta não confirmada.'),{uncertain:true})}if(!r.ok){if(r.status===401&&path!=='login'&&path!=='login-config')showLogin(d.error);throw Object.assign(Error(d.error||'Operação não concluída.'),{uncertain:r.status>=500||r.status===401,unauthorized:r.status===401})}return d}
async function cmd(name,data){if(busy)throw Error('Aguarde a operação atual.');if(!state?.instance)throw Error('Banco piloto indisponível.');if(pending&&pending.instance!==state.instance)throw Error('Operação anterior pertence a outro banco. Não reenvie; preserve o banco original.');if(pending&&(pending.actor?pending.actor!==state.operator:state.role!=='admin'))throw Error('Operação anterior pertence a outro operador. Recupere com o acesso original.');if(pending&&(pending.terminal?pending.terminal!==state.terminal:!['PDV-01','PDV-DEMO'].includes(state.terminal)))throw Error('Operação anterior pertence a outro PDV. Retorne ao terminal original.');let key=JSON.stringify([name,data]);if(pending && pending.key!==key)throw Error('Existe uma operação incerta. Mantenha os dados e repita a mesma operação.');pending||={key,id:crypto.randomUUID(),name,data,instance:state.instance,actor:state.operator,terminal:state.terminal};persistPending();busy=true;try{let result=await api(name,{id:pending.id,data});pending=null;persistPending();return result}catch(e){if(!e.uncertain){pending=null;persistPending()}throw e}finally{busy=false}}
const safe=fn=>async()=>{try{await fn()}catch(e){feedback(e.message)}};
function report(target,s){target.replaceChildren();if(!s){target.append(el('p','Nenhum turno registrado.'));return}const list=[['Turno',s.closedAt?'Fechado':'Aberto'],['Fundo',money(s.opening)],['Vendas',s.sales],['Total de vendas',money(s.gross)],['Devoluções',money(s.refunded||0)],['Vendas líquidas',money(s.net??s.gross)],['Recebimentos de fiado',money(s.creditReceived||0)],['Reembolsos de fiado recebido',money(s.creditRefunded||0)],['Estornos de saldo anterior',money(s.openingCreditReversed||0)],...Object.entries(s.methods).map(([k,v])=>[labels[k],money(v)]),['Suprimentos',money(s.supplies)],['Sangrias',money(s.withdrawals)],['Estornos em dinheiro',money((s.refundMethods?.dinheiro||0)+(s.openingReversalMethods?.dinheiro||0))],['Dinheiro esperado',money(s.expected)]];if(s.counted!==null)list.push(['Dinheiro contado',money(s.counted)],['Diferença',money(s.difference)]);for(const [k,v] of list){let n=el('div',undefined,'report-line');n.append(el('span',k),el('strong',v));target.append(n)}}
async function refresh(){state=await api('state');if(!PREVIEW&&state.entitlement?.mode==='managed-pilot'){text($('notice'),state.entitlement.readOnly?'PILOTO GERENCIADO · Concessão suspensa, expirada ou relógio incompatível. Consulta, backup e fechamento apenas.':'PILOTO GERENCIADO · Concessão verificada localmente. Uso exclusivo de homologação, sem dados reais.');}text($('status'),state.occupied?'Caixa em uso por outro operador':state.current?'Caixa aberto · '+(PREVIEW?'demo':'local'):'Caixa fechado · '+(PREVIEW?'demo':'local'));$('status').classList.toggle('open',!!state.current);$('status').classList.toggle('closed',!state.current);$('open-from-sale').hidden=!!state.current||!!state.occupied||$('view-sale').hidden;text($('station'),state.terminal+' · '+state.operator+(state.operatorName?' · '+state.operatorName:''));applyRole();$('installation-panel').hidden=!(state.role==='admin'&&state.installation&&state.entitlement?.mode==='managed-pilot');if(!$('installation-panel').hidden)text($('installation-status'),(state.entitlement.suspended?'Suspensa · solicite nova autorização':state.entitlement.readOnly?'Renovação necessária':'Válida até '+displayDate(new Date(state.entitlement.expiresAt*1000).toISOString())));renderIdentity(state.store,state.storeLogo);text($('shift-details'),state.occupied?'Outro operador tem turno aberto.':state.current?'Turno ativo de '+state.operator:'Nenhum turno aberto.');$('open').disabled=!!state.current||!!state.occupied||!!state.entitlement?.readOnly;$('close').disabled=!state.current;$('supply').disabled=!state.current||!!state.entitlement?.readOnly;$('withdraw').disabled=!state.current||!!state.entitlement?.readOnly;report($('report'),state.current||state.last);$('print-opening').disabled=!(state.current||state.last);$('print-reading').disabled=!(state.current||state.last);$('shift-admin-filters').hidden=state.role!=='admin';drawCart()}
function total(){let t=0;for(const x of cart.values())t+=Math.floor((x.price*x.qty+500)/1000);return t}
const unitOf=x=>x?.unit==='kg'?'kg':'un',withUnit=(v,x)=>qty(v)+' '+unitOf(x),priceUnit=(v,x)=>money(v)+'/'+unitOf(x);
const editQty=n=>new Intl.NumberFormat('pt-BR',{useGrouping:false,maximumFractionDigits:3}).format(n/1000);
function ensureCartEditable(){if(quoteLink)throw Error('Desvincule o orçamento antes de modificar seus itens.');if(pending||busy)throw Error('Recupere a operação anterior antes de modificar a venda.')}
function paymentPlan(){
 const t=total(),split=$('split-payment').checked,method=$('method').value;
 const payments=[];let sum=0,valid=true;
 if(split){for(const m of Object.keys(labels)){const raw=$('split-'+m).value.trim();try{const v=raw?number(raw):0;if(v<0||v>t)throw Error();if(v)payments.push({method:m,amount:v});sum+=v}catch{valid=false}}}
 else{payments.push({method,amount:t});sum=t}
 const cash=payments.find(x=>x.method==='dinheiro')?.amount||0,credit=payments.some(x=>x.method==='fiado');
 let received=0,cashValid=true;try{received=cash?($('received').value.trim()?number($('received').value):cash):0;cashValid=received>=cash}catch{cashValid=false}
 return {payments,sum,amountValid:valid,cash,credit,received,cashValid,valid:valid&&sum===t&&cashValid&&(!split||payments.length>=2)&&(!credit||!!creditPayPick&&!!$('credit-pay-due').value&&$('credit-pay-due').value>=today())}
}
function drawPayment(){
 const t=total(),enabled=!!state?.current&&!state?.entitlement?.readOnly&&cart.size>0&&!pending&&!busy&&t>0,p=paymentPlan(),split=$('split-payment').checked;
 text($('total'),money(t));text($('payment-total'),money(t));$('start-payment').disabled=!enabled;
 $('method').hidden=split;$('split-fields').hidden=!split;$('cash-input').hidden=!p.cash;$('credit-payment').hidden=!p.credit;
 text($('split-balance'),!p.amountValid?'Revise os valores informados.':p.sum<t?'Falta distribuir '+money(t-p.sum):p.sum>t?'Excedente '+money(p.sum-t):p.payments.length<2?'Informe pelo menos duas formas de pagamento.':'Total distribuído: '+money(p.sum)); 
 text($('change'),!p.cash?'':!p.cashValid?('Informe dinheiro suficiente para a parte em espécie.'):'Troco: '+money(p.received-p.cash));
 $('checkout').disabled=!enabled||!p.valid;
 text($('sale-help'),pending?'Existe uma operação pendente. Use Recuperar operação anterior.':!state?.current?'Abra o caixa para registrar uma venda.':cart.size?'Confira os itens e selecione Receber.':'Pronto para ler o código de barras.');
 $('clear').disabled=!cart.size||!!pending||busy;
}
function drawCart(){let box=$('cart');box.replaceChildren();let n=0,units=0,kilos=0;
 for(const x of cart.values()){n++;if(unitOf(x)==='kg')kilos+=x.qty;else units+=x.qty;let tr=el('tr',undefined,x.id===lastId?'active-row':'');let no=el('td',String(n).padStart(2,'0'),'line-no'),meta=el('td');meta.append(el('strong',x.name),el('small',x.sku));let q=el('td',undefined,'col-qty'),input=el('input');input.className='qty';input.value=editQty(x.qty);input.inputMode='decimal';input.disabled=!!pending||busy||!!quoteLink;input.setAttribute('aria-label','Quantidade de '+x.name);input.addEventListener('change',safe(()=>{try{ensureCartEditable();const num=number(input.value,3);if(num<1||num>1000000)throw Error('Quantidade inválida.');x.qty=num;lastId=x.id;}catch(e){input.value=editQty(x.qty);throw e}drawCart()}));q.append(input,el('small',unitOf(x)));
 let unit=el('td',priceUnit(x.price,x),'col-unit'),subtotal=el('td',money(Math.floor((x.price*x.qty+500)/1000)),'col-value');let cell=el('td',undefined,'col-remove'),remove=el('button','×','remove-item');remove.disabled=!!pending||busy||!!quoteLink;remove.setAttribute('aria-label','Remover '+x.name);remove.onclick=safe(()=>{ensureCartEditable();cart.delete(x.id);if(lastId===x.id)lastId=[...cart.keys()].at(-1)||null;drawCart()});cell.append(remove);tr.append(no,meta,q,unit,subtotal,cell);box.append(tr);}
 $('quote-link-banner').hidden=!quoteLink;text($('quote-linked'),quoteLink?'Orçamento '+quoteLink.slice(0,8).toUpperCase()+' · itens vinculados':'');$('quote-unlink').disabled=!!pending||busy;$('cart-empty').hidden=cart.size>0;text($('cart-count'),cart.size+' '+(cart.size===1?'item':'itens'));text($('cart-units'),qty(units)+' unidade(s)'+(kilos?' · '+qty(kilos)+' kg':''));
 let last=cart.get(lastId);text($('last-item-name'),last?last.name:'Aguardando produto');text($('last-item-qty'),last?withUnit(last.qty,last):'0');text($('last-item-unit'),last?priceUnit(last.price,last):money(0));text($('last-item-subtotal'),money(last?Math.floor((last.price*last.qty+500)/1000):0));drawPayment();
}
function add(p){ensureCartEditable();if(!state?.current)throw Error('Abra o caixa antes de adicionar produtos.');
 if(unitOf(p)==='kg'){weightPick=p;$('weight-value').value='';$('weight-unit').value='kg';text($('weight-product'),p.name);text($('weight-price'),'Preço: '+priceUnit(p.price,p));weightPreview();$('weight-dialog').showModal();$('weight-value').focus();return}
 return addQuantity(p,number($('scan-qty').value,3))
}
function weightAmount(){const raw=$('weight-value').value,q=$('weight-unit').value==='g'?(/^\d+$/.test(raw.trim())?Number(raw.trim()):NaN):number(raw,3);if(!Number.isSafeInteger(q)||q<1||q>1000000)throw Error('Informe peso líquido entre 1 g e 1.000 kg.');return q}
function weightPreview(){let q=null;try{q=weightAmount()}catch{}text($('weight-subtotal'),money(q!==null&&weightPick?Math.floor((weightPick.price*q+500)/1000):0));$('weight-add').disabled=q===null||!weightPick||busy||!!pending;text($('weight-feedback'),q===null&&$('weight-value').value?'Informe somente peso numérico válido.':'')}
$('weight-value').oninput=weightPreview;$('weight-unit').onchange=()=>{$('weight-value').value='';weightPreview();$('weight-value').focus()};
$('weight-value').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();weightPreview()}};
$('weight-cancel').onclick=()=>{$('weight-dialog').close();weightPick=null;$('search').focus()};
$('weight-dialog').addEventListener('cancel',()=>{weightPick=null});
$('weight-add').onclick=safe(()=>{if(!weightPick||$('weight-add').disabled)return;const p=weightPick,q=weightAmount();$('weight-dialog').close();weightPick=null;addQuantity(p,q)});
function addQuantity(p,q){ensureCartEditable();if(!state?.current)throw Error('Abra o caixa antes de adicionar produtos.');if(q<1||q>1000000)throw Error('Quantidade inválida.');let x=cart.get(p.id);if(x){if(x.revision!==p.revision)throw Error('Preço alterado. Remova o item e inclua novamente.');if(x.qty+q>1000000)throw Error('Quantidade acima do limite.');x.qty+=q;}else{if(cart.size>=99)throw Error('Limite de itens da venda.');cart.set(p.id,{...p,qty:q})}
 lastId=p.id;drawCart();$('search').value='';$('scan-qty').value='1';browse=false;$('catalog').hidden=true;$('browse-products').setAttribute('aria-expanded','false');searchSeq++;$('search').focus();feedback(p.name+' adicionado.'+(p.stock<q?' Atenção: saldo pode ficar negativo.':''));
 const tr=$('cart').querySelector('.active-row'),scroller=$('cart').closest('.cart-table-wrap');if(tr&&scroller){const t=tr.getBoundingClientRect(),b=scroller.getBoundingClientRect();if(t.bottom>b.bottom)scroller.scrollTop+=t.bottom-b.bottom;else if(t.top<b.top+32)scroller.scrollTop-=b.top+32-t.top;} 
}
function productRow(p,admin){let row=el('div',undefined,'item'),info=el('div');info.append(el('strong',p.name),el('small',p.sku+' · Estoque '+withUnit(p.stock,p),p.stock<=0?'warn':''));const price=el('span',priceUnit(p.price,p),'amount'),b=el('button',admin?'Editar':'Adicionar');b.onclick=safe(()=>admin?select(p):add(p));row.append(info,price,b);return row}
async function loadCatalog(){let n=++searchSeq,q=$('search').value.trim(),box=$('catalog');if(!q&&!browse){box.replaceChildren();box.hidden=true;return []}const rows=await api('catalog?q='+encodeURIComponent(q));if(n!==searchSeq)return;box.hidden=false;box.replaceChildren();for(const p of rows)box.append(productRow(p,false));if(!rows.length)box.append(el('p','Nenhum produto encontrado.'));return rows}
async function scanAdd(){
 if(scanBusy)return;const q=$('search').value.trim();if(!q){feedback('Leia ou informe um código, ou consulte os produtos.');$('search').focus();return}scanBusy=true;
 try{
  const rows=await loadCatalog();if($('search').value.trim()!==q||!rows)return;
  const exact=rows.find(p=>p.sku===q);if(exact){add(exact);return}
  if(/^\d{13}$/.test(q)){
   const mod=await weightLabelModule,profile=await api('weight-label');if($('search').value.trim()!==q)return;
   const label=mod.decodeWeightLabel(q,profile);
   if(label){const options=await api('catalog?q='+encodeURIComponent(label.sku));if($('search').value.trim()!==q)return;const p=options.find(x=>x.sku===label.sku);if(!p||unitOf(p)!=='kg')throw Error('Código da etiqueta não corresponde a um produto por kg. Confira o cadastro.');add(p);$('weight-unit').value='g';$('weight-value').value=String(label.grams);weightPreview();text($('weight-feedback'),'Peso lido da etiqueta. Confira antes de adicionar.');return}
  }
  if(rows.length===1)add(rows[0]);else feedback(rows.length?'Selecione o produto na lista.':'Produto não encontrado.');
 }finally{scanBusy=false}
}
function openPayment(){if($('start-payment').disabled)return;drawPayment();text($('payment-feedback'),'');$('payment-dialog').showModal();$('method').focus()}
async function loadProducts(){let rows=await api('catalog?q='+encodeURIComponent($('product-search').value));$('product-list').replaceChildren(...rows.map(p=>productRow(p,true)))}
function select(p){picked=p;$('sale-unit').value=unitOf(p);updateUnitLabels();$('price-mode').value='manual';$('price-percent').value='';pricePreview();$('sku').value=p.sku;$('name').value=p.name;$('cost').value=(p.cost/100).toFixed(2).replace('.',',');$('price').value=(p.price/100).toFixed(2).replace('.',',');text($('selected-product'),p.name+' · Saldo '+withUnit(p.stock,p));}
function clearForm(){picked=null;$('sale-unit').value='un';updateUnitLabels();$('price-mode').value='manual';$('price-percent').value='';pricePreview();for(const k of ['sku','name','cost','price'])$(k).value='';text($('selected-product'),'Escolha um produto.')}
function updateUnitLabels(){const unit=$('sale-unit').value;const label=unit==='kg'?'kg':'un.';text($('cost-label'),'Custo por '+label+' (R$)');text($('price-label'),'Venda por '+label+' (R$)');text($('unit-hint'),unit==='kg'?'Preço por quilograma. Venda em kg ou gramas; estoque em kg.':'Informe custo e preço por unidade.');}
$('sale-unit').onchange=updateUnitLabels;
function shift(){if(!state?.current)throw Error('Abra o caixa primeiro.');return state.current.shift}
const screenNames={sale:'Frente de caixa',cash:'Controle de caixa',credit:'Caderninho Digital',quotes:'Orçamentos',returns:'Devoluções e estornos',products:'Cadastro de produtos',stock:'Controle de estoque',purchases:'Compras e entradas',reports:'Relatórios',brand:'Loja e segurança'};
function show(view){if(state?.role==='cashier'&&!cashierViews.has(view))return;for(const v of Object.keys(screenNames)){$('view-'+v).hidden=v!==view;$('nav-'+v).setAttribute('aria-pressed',String(v===view))}text($('page-title'),screenNames[view]);$('open-from-sale').hidden=view!=='sale'||!!state?.current||!!state?.occupied;if(view==='sale'){$('search').focus();drawCart()}if(view==='products')safe(loadProducts)();if(view==='cash')safe(refresh)();if(view==='credit'){safe(loadCreditList)();if(creditPick)safe(()=>selectCredit(creditPick.customer.id))()}if(view==='quotes'){safe(loadQuoteCatalog)();safe(loadQuoteHistory)();if(quotePick)safe(()=>selectQuote(quotePick.id))()}if(view==='returns'){safe(loadReturnList)();if(returnPick)safe(()=>selectReturn(returnPick.id))()}if(view==='stock'){safe(loadStock)();safe(loadStockHistory)()}if(view==='purchases'){safe(loadPurchaseCatalog)();safe(loadPurchaseHistory)()}if(view==='reports')safe(loadReport)();if(view==='brand'){loadBrandForm();safe(loadWeightLabel)();safe(loadOperators)();safe(loadTerminals)()}}
function mark(name,logo,photo,initial){text(initial,[...name.trim()][0]?.toUpperCase()||'L');photo.hidden=!logo;initial.hidden=!!logo;if(logo)photo.src=logo;else photo.removeAttribute('src')}
function renderIdentity(name,logo){text($('store-name'),name);$('store-name').title=name;mark(name,logo,$('store-logo'),$('store-initials'))}
function previewBrand(){const name=$('store-name-input').value.trim()||'Sua loja';text($('brand-preview-name'),name);mark(name,brandDraft,$('brand-preview-logo'),$('brand-preview-initials'))}
function loadBrandForm(){if(!state)return;brandSeq++;$('brand-save').disabled=false;brandDraft=state.storeLogo||null;$('store-name-input').value=state.store;$('store-logo-input').value='';previewBrand()}
$('store-name-input').oninput=previewBrand;
$('store-logo-input').onchange=safe(async()=>{let seq=++brandSeq,f=$('store-logo-input').files[0];if(!f){$('brand-save').disabled=false;return;}$('brand-save').disabled=true;try{if(!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>4*1024*1024)throw Error('Escolha PNG, JPG ou WebP de até 4 MB.');let image=await createImageBitmap(f);try{if(image.width>4096||image.height>4096)throw Error('Imagem acima de 4096 pixels.');let c=document.createElement('canvas');c.width=c.height=96;let ctx=c.getContext('2d');let scale=Math.min(96/image.width,96/image.height),w=image.width*scale,h=image.height*scale;ctx.drawImage(image,(96-w)/2,(96-h)/2,w,h);let logo=c.toDataURL('image/png');if(logo.length>60000)throw Error('Logomarca acima do limite.');if(seq===brandSeq){brandDraft=logo;previewBrand()}}finally{image.close()}}catch(e){if(seq===brandSeq)$('store-logo-input').value='';throw e}finally{if(seq===brandSeq)$('brand-save').disabled=false}});
$('brand-remove').onclick=()=>{brandSeq++;$('brand-save').disabled=false;brandDraft=null;$('store-logo-input').value='';previewBrand()};
$('brand-save').onclick=safe(async()=>{await cmd('brand',{name:$('store-name-input').value,logo:brandDraft});await refresh();loadBrandForm();feedback('Identidade da loja salva.')});
async function loadWeightLabel(){for(const id of ['label-enabled','label-prefix','label-plu','label-grams','label-save'])$(id).disabled=true;const p=await api('weight-label');$('label-enabled').checked=p.enabled;$('label-prefix').value=p.prefix;$('label-plu').value=String(p.pluLength);$('label-grams').value=String(p.gramsPerUnit);for(const id of ['label-enabled','label-prefix','label-plu','label-grams','label-save'])$(id).disabled=!!state?.entitlement?.readOnly;}
$('label-save').onclick=safe(async()=>{const mod=await weightLabelModule,p=mod.validateWeightLabel({enabled:$('label-enabled').checked,prefix:$('label-prefix').value.trim(),pluLength:Number($('label-plu').value),gramsPerUnit:Number($('label-grams').value)});await cmd('weight-label',p);await loadWeightLabel();text($('label-note'),'Configuração salva. Teste uma etiqueta da sua balança antes de operar.');});
// Backup tools operate entirely within the local browser / local server; the preview uses fake data only.
let backupBusy=false;
const backupNote=s=>text($('backup-note'),s);
function keyClear(){for(const id of ['backup-key-a','backup-key-b'])$(id).value='';$('backup-keys').hidden=true}
$('backup-key-clear').onclick=keyClear;
for(const k of ['a','b'])$('backup-copy-'+k).onclick=safe(async()=>{const n=$('backup-key-'+k);if(!n.value)return;try{await navigator.clipboard.writeText(n.value);backupNote('Chave copiada. Guarde-a separada do arquivo.')}catch{n.focus();n.select();backupNote('Selecione e copie a chave manualmente.')}});
let entitlementBusy=false;
function entitlementNote(message){text($('installation-feedback'),message)}
$('installation-grant').onchange=()=>{$('installation-renew').disabled=!$('installation-grant').files.length||entitlementBusy};
$('installation-renew').onclick=safe(async()=>{if(entitlementBusy||state?.role!=='admin'||!state.installation)return;const f=$('installation-grant').files[0];if(!f||f.size>4096)throw Error('Escolha o arquivo de autorização válido.');entitlementBusy=true;$('installation-renew').disabled=true;try{await api('entitlement-renew',{grant:await f.text()});$('installation-grant').value='';await refresh();entitlementNote('Autorização renovada. Nenhum registro comercial foi alterado.')}catch(e){entitlementNote(e.message);throw e}finally{entitlementBusy=false;$('installation-renew').disabled=!$('installation-grant').files.length}});
$('installation-suspend').onclick=safe(async()=>{if(entitlementBusy||state?.role!=='admin'||!state.installation)return;if(!confirm('Suspender novos lançamentos deste PDV? A consulta, o backup e o fechamento permanecem disponíveis. Para reativar, será necessária nova autorização.'))return;entitlementBusy=true;try{await api('entitlement-suspend',{confirm:true});await refresh();entitlementNote('Autorização suspensa neste servidor. Histórico preservado.')}catch(e){entitlementNote(e.message);throw e}finally{entitlementBusy=false}});
$('installation-export').onclick=safe(()=>{if(state?.role!=='admin'||!state.installation)throw Error('Identificação não disponível.');downloadBlob(new Blob([JSON.stringify(state.installation,null,2)],{type:'application/json'}),'anna-commerce-instalacao.json')});
function downloadBlob(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)}
async function backupBinary(path,raw){
 let r;try{r=await fetch('/api/'+path,{method:raw?'POST':'GET',headers:{Authorization:'Bearer '+(token||''),...(raw?{'Content-Type':'application/octet-stream'}:{})},...(raw?{body:raw}:{})})}catch{throw Error('Sem comunicação com o servidor local.')}
 if(!r.ok){let d;try{d=await r.json()}catch{}throw Error(d?.error||'Não foi possível concluir a cópia.')}
 return raw?await r.json():new Uint8Array(await r.arrayBuffer())
}
$('backup-create').onclick=safe(async()=>{
 if(backupBusy||busy||pending)throw Error('Conclua ou recupere a operação pendente antes da cópia.');
 if(!$('backup-keys').hidden&&!confirm('Gerar outra cópia e duas novas chaves? Guarde as chaves da cópia anterior primeiro.'))return;
 keyClear();backupBusy=true;$('backup-create').disabled=true;$('backup-recover').disabled=true;backupNote('Preparando cópia consistente e criptografando…');
 let raw=null;try{raw=PREVIEW?(await previewModule).backupData():await backupBinary('backup');const cryptoBackup=await import('./backup.mjs'),r=await cryptoBackup.createEncryptedBackup(raw,PREVIEW?'demo-json':'sqlite');
  $('backup-key-a').value=r.keys[0];$('backup-key-b').value=r.keys[1];$('backup-keys').hidden=false;
  downloadBlob(r.blob,'AnnA-Commerce-'+(PREVIEW?'DEMO-':'')+today()+'-'+crypto.randomUUID().slice(0,8)+'.annabackup');
  backupNote('Cópia criptografada preparada. Guarde as duas chaves independentemente do arquivo. '+(PREVIEW?'Esta cópia contém somente a demonstração fictícia.':'Nenhuma venda ou configuração foi alterada.'))
 }catch(e){backupNote(e.message);throw e}finally{raw?.fill(0);backupBusy=false;$('backup-create').disabled=false;$('backup-recover').disabled=false}
});
$('backup-recover').onclick=safe(async()=>{
 if(backupBusy||busy||pending)throw Error('Conclua a operação pendente antes de recuperar uma cópia.');
 const file=$('backup-file').files[0],code=$('backup-recovery-key').value;if(!file||!code)throw Error('Selecione o arquivo e informe uma chave.');
 if(!confirm(PREVIEW?'Validar cópia fictícia sem alterar a demonstração atual?':'Validar a cópia e criar um banco de recuperação separado, sem substituir o ativo?'))return;
 backupBusy=true;$('backup-create').disabled=true;$('backup-recover').disabled=true;$('backup-result').replaceChildren();backupNote('Descriptografando e conferindo integridade…');let result,raw=null;
 try{const {decryptBackup}=await import('./backup.mjs');const d=await decryptBackup(file,code,PREVIEW?'demo-json':'sqlite');raw=d.raw;result=PREVIEW?(await previewModule).checkDemoRecovery(raw):await backupBinary('backup-recovery',raw);
  const box=$('backup-result');box.replaceChildren(el('strong',PREVIEW?'Cópia de demonstração validada':'Cópia local de recuperação criada'),...Object.entries(result.counts).map(([k,v])=>itemLine(({stores:'Lojas',products:'Produtos',sales:'Vendas',purchases:'Compras',returns:'Devoluções',quotes:'Orçamentos',customers:'Clientes',credits:'Contas a receber',credit_receipts:'Recebimentos de fiado',opening_credits:'Saldos anteriores',opening_credit_reversals:'Estornos de saldo anterior',purchase_lots:'Lotes de entrada',stock_counts:'Conferências'})[k]||k,'Registros',String(v))));
  if(result.file)box.append(el('p','Arquivo criado em recovery/'+result.file),el('p','Com o servidor encerrado, uma execução separada pode apontar para a cópia com --data. Não substitua o banco ativo sem conferência.'));
  backupNote(PREVIEW?'Cópia conferida, sem alterar os dados fictícios atuais.':'Integridade validada. Banco atual intacto.');$('backup-recovery-key').value='';$('backup-file').value=''
 }catch(e){backupNote(e.message);throw e}finally{raw?.fill(0);backupBusy=false;$('backup-create').disabled=false;$('backup-recover').disabled=false}
});
const cashierViews=new Set(['sale','cash','credit','quotes']);
function applyRole(){const admin=state?.role==='admin';for(const v of Object.keys(screenNames))$('nav-'+v).hidden=!admin&&!cashierViews.has(v);$('preview-reset').hidden=!PREVIEW||!admin}
function showLogin(msg=''){
 document.querySelector('main').hidden=true;$('auth-panel').hidden=false;$('demo-admin-login').hidden=!PREVIEW;text($('login-note'),msg||'Informe código e PIN de um operador cadastrado.');$('login-pin').value='';$('login-pair').value='';api('login-config').then(cfg=>{if(cfg.pairingRequired){$('pair-details').open=true;text($('pair-note'),'Rede local: código e chave de pareamento obrigatórios neste PDV.')}}).catch(()=>{});
}
function showWorkspace(){document.querySelector('main').hidden=false;$('auth-panel').hidden=true;applyRole()}
$('login-button').onclick=async()=>{
 $('login-button').disabled=true;try{const r=await api('login',{code:$('login-code').value.trim(),pin:$('login-pin').value,terminal:$('login-terminal').value.trim().toUpperCase(),pairingKey:$('login-pair').value.trim()});if(!PREVIEW){token=r.token;sessionStorage.setItem('anna.gc.pilot.token',token)}$('login-pin').value='';location.reload()}catch(e){text($('login-note'),e.message)}finally{$('login-pin').value='';$('login-pair').value='';$('login-button').disabled=false}
};
$('login-pin').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('login-button').click()}};
$('demo-admin-login').onclick=safe(async()=>{await api('demo-admin',{});location.reload()});
$('auth-logout').onclick=safe(async()=>{
 if(busy||pending||backupBusy)throw Error('Resolva a operação pendente antes de trocar o acesso.');
 if(cart.size||purchaseCart.size||quoteCart.size)throw Error('Finalize ou limpe os rascunhos antes de trocar o acesso.');
 if(!confirm('Sair deste acesso? O turno aberto permanece vinculado ao operador.'))return;
 await api('logout',{});sessionStorage.removeItem('anna.gc.pilot.token');token=null;location.reload()
});
let operatorPick=null;
async function loadOperators(){
 if(state?.role!=='admin')return;const rows=await api('operators'),box=$('operators-list');box.replaceChildren();
 for(const x of rows){const row=el('div',undefined,'item'),meta=el('div'),b=el('button','Selecionar');meta.append(el('strong',x.name),el('small',x.code+' · '+(x.active?'Ativo':'Desativado')));b.onclick=()=>selectOperator(x);row.append(meta,b);box.append(row)}
 if(!rows.length)box.append(el('p','Nenhum operador cadastrado.'));
 if(operatorPick){const x=rows.find(r=>r.code===operatorPick.code);if(x)selectOperator(x);else{$('operator-actions').hidden=true;operatorPick=null}}
}
function selectOperator(x){operatorPick=x;$('operator-actions').hidden=false;text($('operator-selected'),x.name+' · '+x.code);text($('operator-toggle'),x.active?'Desativar acesso':'Reativar acesso');$('operator-new-pin').value=''}
$('operator-create').onclick=safe(async()=>{
 const pin=$('operator-pin').value;try{await api('operator-create',{code:$('operator-code').value.trim(),name:$('operator-name').value,pin});$('operator-code').value='';$('operator-name').value='';await loadOperators();text($('operator-note'),'Operador cadastrado. PIN não é mostrado nem exportado.')}finally{$('operator-pin').value=''}
});
$('operator-toggle').onclick=safe(async()=>{if(!operatorPick)return;const x=operatorPick;if(!confirm((x.active?'Desativar':'Reativar')+' o acesso de '+x.name+'?'))return;await api('operator-update',{code:x.code,revision:x.revision,action:x.active?'disable':'enable'});await loadOperators();text($('operator-note'),'Acesso atualizado.')});
$('operator-reset').onclick=safe(async()=>{if(!operatorPick)return;const x=operatorPick,pin=$('operator-new-pin').value;if(!confirm('Redefinir PIN e encerrar sessões anteriores?'))return;try{await api('operator-update',{code:x.code,revision:x.revision,action:'reset-pin',pin});await loadOperators();text($('operator-note'),'PIN redefinido. Sessões anteriores revogadas.')}finally{$('operator-new-pin').value=''}});
let terminalPick=null;
function terminalKeyClear(){$('terminal-key').value='';$('terminal-key-box').hidden=true}
$('terminal-hide').onclick=terminalKeyClear;
$('terminal-copy').onclick=safe(async()=>{const n=$('terminal-key');if(!n.value)return;try{await navigator.clipboard.writeText(n.value);text($('terminal-note'),'Chave copiada. Entregue somente ao operador autorizado.')}catch{n.focus();n.select();text($('terminal-note'),'Selecione e copie a chave manualmente.')}});
async function loadTerminals(){
 if(state?.role!=='admin')return;const rows=await api('terminals'),box=$('terminals-list');box.replaceChildren();text($('lan-mode'),state.lanMode?'Rede local TLS':'Modo local / simulação');
 for(const x of rows){const row=el('div',undefined,'item'),meta=el('div'),b=el('button','Selecionar');meta.append(el('strong',x.code+' · '+x.name),el('small',(x.active?'Ativo':'Desativado')+(x.occupied?' · Caixa aberto: '+x.occupied:'')));b.onclick=()=>selectTerminal(x);row.append(meta,b);box.append(row)}
 if(!rows.length)box.append(el('p','Nenhum terminal pareado.'));
 if(terminalPick){const x=rows.find(r=>r.code===terminalPick.code);if(x)selectTerminal(x);else{$('terminal-actions').hidden=true;terminalPick=null}}
}
function selectTerminal(x){terminalPick=x;$('terminal-actions').hidden=false;text($('terminal-selected'),x.code+' · '+x.name);text($('terminal-toggle'),x.active?'Desativar PDV':'Reativar PDV')}
function terminalShowKey(r){if(r.pairingKey){$('terminal-key').value=r.pairingKey;$('terminal-key-box').hidden=false;text($('terminal-note'),'Chave gerada. Guarde-a; não aparece novamente na lista.')}} 
$('terminal-create').onclick=safe(async()=>{if(!$('terminal-key-box').hidden&&!confirm('Guarde a chave anterior antes de gerar outra. Continuar?'))return;terminalKeyClear();const r=await api('terminal-create',{code:$('terminal-code').value.trim().toUpperCase(),name:$('terminal-name').value});$('terminal-code').value='';$('terminal-name').value='';terminalShowKey(r);await loadTerminals()});
$('terminal-toggle').onclick=safe(async()=>{if(!terminalPick)return;const x=terminalPick;if(!confirm((x.active?'Desativar':'Reativar')+' o PDV '+x.code+'?'))return;await api('terminal-update',{code:x.code,revision:x.revision,action:x.active?'disable':'enable'});await loadTerminals();text($('terminal-note'),'Acesso do terminal atualizado.')});
$('terminal-rotate').onclick=safe(async()=>{if(!terminalPick)return;const x=terminalPick;if(!confirm('Gerar nova chave e revogar o pareamento anterior do PDV '+x.code+'?'))return;terminalKeyClear();const r=await api('terminal-update',{code:x.code,revision:x.revision,action:'rotate-key'});terminalShowKey(r);await loadTerminals()});
for(const v of Object.keys(screenNames))$('nav-'+v).onclick=()=>show(v);
$('open-from-sale').onclick=()=>{show('cash');$('opening').focus()};$('search').oninput=safe(loadCatalog);$('product-search').oninput=safe(loadProducts);$('scan-add').onclick=safe(scanAdd);
$('browse-products').onclick=safe(async()=>{browse=!browse;$('browse-products').setAttribute('aria-expanded',String(browse));if(!browse&&!$('search').value.trim()){$('catalog').hidden=true;return}await loadCatalog();});
for(const k of ['search','scan-qty'])$(k).addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();safe(scanAdd)()}});
document.addEventListener('keydown',e=>{if($('payment-dialog').open||$('weight-dialog').open)return;if(e.key==='Escape'&&!$('catalog').hidden){e.preventDefault();browse=false;$('catalog').hidden=true;$('browse-products').setAttribute('aria-expanded','false');searchSeq++;return}if(e.key==='F2'){e.preventDefault();show('sale');$('search').focus()}if(e.key==='F4'){e.preventDefault();show('sale');$('scan-qty').focus();$('scan-qty').select()}if(e.key==='F8'){e.preventDefault();if(!$('view-sale').hidden)openPayment()}});
function prepareCredit(){if(!$('credit-pay-due').value){const d=new Date(today()+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+30);$('credit-pay-due').value=d.toISOString().slice(0,10)}safe(loadCreditPicker)()}
$('method').onchange=()=>{if($('method').value==='fiado'){prepareCredit();$('credit-pay-search').focus()}drawPayment();if($('method').value==='dinheiro')$('received').focus()};
$('split-payment').onchange=()=>{$('received').value='';if($('split-payment').checked)prepareCredit();drawPayment()};
for(const m of Object.keys(labels))$('split-'+m).oninput=drawPayment;
$('received').oninput=drawPayment;

$('start-payment').onclick=openPayment;$('cancel-payment').onclick=()=>{if(!busy){$('payment-dialog').close();$('search').focus()}};$('payment-dialog').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
$('clear').onclick=safe(()=>{ensureCartEditable();if(cart.size&&confirm('Limpar os itens da venda?')){cart.clear();lastId=null;drawCart();$('search').focus()}});
$('open').onclick=safe(async()=>{await cmd('open',{opening:number($('opening').value)});await refresh();feedback('Caixa aberto.')});
$('refresh').onclick=safe(async()=>{await refresh();feedback('Leitura parcial atualizada sem fechar o caixa.')});
let selectedShift=null,shiftSeq=0;
$('shift-from').value=today();$('shift-to').value=today();
async function loadShifts(){const seq=++shiftSeq,q=new URLSearchParams({start:$('shift-from').value,end:$('shift-to').value,terminal:$('shift-pdv').value.trim(),operator:$('shift-operator').value.trim()});selectedShift=null;$('shift-detail').hidden=true;const result=await api('shift-history?'+q);if(seq!==shiftSeq)return;const box=$('shift-list');box.replaceChildren();for(const x of result.rows){const row=el('div',undefined,'item'),meta=el('div'),b=el('button','Ver leitura');meta.append(el('strong',x.terminal+' · '+x.operator),el('small',displayDate(x.opened_at)+' · '+(x.closed_at?'Fechado':'Aberto')));b.onclick=safe(async()=>{let s=await api('shift-detail?id='+encodeURIComponent(x.id));if(seq!==shiftSeq)return;selectedShift=s.shift;text($('shift-selected'),s.terminal+' · '+s.operator+' · '+(s.closedAt?'Fechado':'Aberto'));report($('shift-report'),s);$('shift-print-reading').textContent=s.closedAt?'Imprimir fechamento':'Imprimir parcial';$('shift-detail').hidden=false});row.append(meta,b);box.append(row)}if(!result.rows.length)box.append(el('p','Nenhum turno encontrado.'));if(result.truncated)box.append(el('p','Exibindo até 200 turnos. Reduza o período.'))}
$('shift-search').onclick=safe(loadShifts);
async function printShift(id,openingOnly){if(!id)throw Error('Selecione um turno.');const s=await api('shift-detail?id='+encodeURIComponent(id)),box=$('cash-print'),title=openingOnly?'ABERTURA DE CAIXA':s.closedAt?'FECHAMENTO DE CAIXA':'LEITURA PARCIAL';
 box.replaceChildren(el('h1',state.store),el('h2',title),el('p','AnnA Commerce · leitura gerencial não fiscal'),el('p','PDV: '+s.terminal+' · Operador: '+s.operator),el('p','Turno: '+s.shift),el('p','Abertura: '+displayDate(s.openedAt)),...(s.closedAt&&!openingOnly?[el('p','Fechamento: '+displayDate(s.closedAt))]:[]),el('p','Emissão: '+displayDate(new Date().toISOString())));
 if(openingOnly)box.append(itemLine('Fundo de troco inicial','Valor registrado na abertura',money(s.opening)));else{const rows=el('div');report(rows,s);box.append(rows)}
 box.append(el('p','Documento gerencial. Não substitui obrigação fiscal.'));box.hidden=false;document.body.classList.add('printing-cash');try{window.print()}finally{box.hidden=true;document.body.classList.remove('printing-cash')}}
$('print-opening').onclick=safe(()=>printShift((state.current||state.last)?.shift,true));$('print-reading').onclick=safe(()=>printShift((state.current||state.last)?.shift,false));
$('shift-print-opening').onclick=safe(()=>printShift(selectedShift,true));$('shift-print-reading').onclick=safe(()=>printShift(selectedShift,false));

for(const [k,sgn] of [['supply',1],['withdraw',-1]])$(k).onclick=safe(async()=>{let a=number($('cash-amount').value);if(a<=0)throw Error('Informe valor positivo.');await cmd('cash',{shift:shift(),delta:a*sgn,reason:$('reason').value});await refresh();feedback('Movimentação registrada.');$('cash-amount').value='';$('reason').value=''});
$('close').onclick=safe(async()=>{let c=number($('counted').value);if(c<0)throw Error('Contagem inválida.');if(cart.size)throw Error('Finalize ou limpe o carrinho antes do fechamento.');if(!confirm('Encerrar o turno atual?'))return;await cmd('close',{shift:shift(),counted:c});await refresh();feedback('Caixa fechado; diferença preservada.')});
$('save-product').onclick=safe(async()=>{let d={sku:$('sku').value,name:$('name').value,unit:$('sale-unit').value,cost:number($('cost').value),price:number($('price').value)};if($('price-mode').value!=='manual'){d.pricingMode=$('price-mode').value;d.percentBps=number($('price-percent').value)}if(picked){d.id=picked.id;d.revision=picked.revision}await cmd('product',d);clearForm();await loadProducts();await loadCatalog();feedback('Produto salvo; histórico de preço preservado.')});$('new-product').onclick=clearForm;
$('adjust').onclick=safe(async()=>{if(!picked)throw Error('Escolha um produto.');const r=await cmd('adjust',{id:picked.id,delta:number($('delta').value,3),reason:$('stock-reason').value});picked.stock=r.stock;select(picked);await loadProducts();await loadCatalog();feedback('Movimento registrado.');$('delta').value='';$('stock-reason').value=''});
$('checkout').onclick=safe(async()=>{if($('checkout').disabled)return;const plan=paymentPlan();if(!plan.valid)return;let r;
 $('checkout').disabled=true;
 try{r=await cmd('sale',{shift:shift(),items:[...cart.values()].map(x=>({id:x.id,qty:x.qty,revision:x.revision})),payments:plan.payments,cashReceived:plan.received,...(quoteLink?{quote:quoteLink}:{}),...(plan.credit?{customer:creditPayPick.id,dueOn:$('credit-pay-due').value}:{})});}
 catch(e){if(e.uncertain)$('payment-dialog').close();drawCart();throw e;}
 showReceipt({...r,created_at:r.created_at||r.at||new Date().toISOString(),terminal:r.terminal||state.terminal,operator:r.operator||state.operator,refunded:0},false);cart.clear();quoteLink=null;creditPayPick=null;$('credit-pay-search').value='';$('credit-pay-customer').value='';$('credit-pay-due').value='';lastId=null;$('received').value='';$('method').value='dinheiro';$('split-payment').checked=false;for(const m of Object.keys(labels))$('split-'+m).value='';$('payment-dialog').close();await refresh();await loadCatalog();$('search').focus();feedback('Venda gravada.'+(r.warnings.length?' Estoque negativo registrado para conferência.':''))});let currentReceipt=null;
function showReceipt(r,reprint){
 currentReceipt={r,reprint};const details=$('receipt-details');
 details.replaceChildren(el('p','Venda: '+r.id.slice(0,8).toUpperCase()),...r.items.map(x=>el('p',withUnit(x.qty,x)+' × '+x.name+' · '+money(x.total))),el('strong','Total: '+money(r.total)+(r.change===null?' | Troco não registrado':' | Troco: '+money(r.change))),...Object.entries(r.payments).map(([m,v])=>el('p',labels[m]+': '+money(v))),...(r.credit?[el('p','Fiado: '+money(r.credit)+' · Vencimento '+quoteDate(r.dueOn))]:[]),...(r.refunded?[el('p','Devoluções posteriores: '+money(r.refunded))]:[]),el('p','Registro manual — não comprova liquidação eletrônica.'));
 text($('last-sale-title'),(reprint?'2ª via':'Última venda')+' · '+money(r.total));$('last-sale').hidden=false
}
$('receipt-lookup').onclick=safe(async()=>{const code=$('receipt-code').value.trim();currentReceipt=null;$('last-sale').hidden=true;const r=await api('receipt?code='+encodeURIComponent(code));showReceipt(r,true);feedback('Comprovante localizado. Selecione imprimir para emitir a segunda via.')});
$('receipt-code').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('receipt-lookup').click()}};
const paperKey='anna.gc.receipt-paper';try{const p=localStorage.getItem(paperKey);if(['58','80','a4'].includes(p))$('receipt-paper').value=p}catch{}
$('receipt-paper').onchange=()=>{try{localStorage.setItem(paperKey,$('receipt-paper').value)}catch{}};
$('print').onclick=()=>{if(!currentReceipt)return;const {r,reprint}=currentReceipt,box=$('receipt-print'),paper=$('receipt-paper').value;box.className='paper-'+paper;box.replaceChildren(el('h1',state.store),el('p','AnnA Commerce · '+(reprint?'2ª VIA':'COMPROVANTE')),el('strong','NÃO FISCAL'),el('p',displayDate(r.created_at)+' · '+r.terminal),el('p','Operador: '+r.operator),el('p','Venda: '+r.id.slice(0,8).toUpperCase()),el('small','Identificador: '+r.id),...r.items.map(x=>itemLine(x.name,withUnit(x.qty,x)+' × '+money(x.price),money(x.total))),el('h2','TOTAL '+money(r.total)),...Object.entries(r.payments).map(([m,v])=>itemLine(labels[m],'',money(v))),el('p',r.change===null?'Troco não registrado':'Troco: '+money(r.change)),...(r.credit?[el('p','Vencimento do fiado: '+quoteDate(r.dueOn))]:[]),...(r.refunded?[el('p','Devoluções posteriores: '+money(r.refunded))]:[]),el('p','Registro manual. Não é documento fiscal nem comprovante de liquidação eletrônica.'));document.body.classList.add('printing-receipt');box.hidden=false;try{window.print()}finally{box.hidden=true;document.body.classList.remove('printing-receipt')}};

function pricePreview(){let mode=$('price-mode').value;$('percent-field').hidden=mode==='manual';$('price').readOnly=mode!=='manual';if(mode==='manual'){text($('price-hint'),'Informe o valor de venda desejado.');return}try{const cost=number($('cost').value),bps=number($('price-percent').value);if(cost<=0||bps<0||bps>100000||(mode==='margin'&&bps>=10000))throw Error();const den=mode==='margin'?10000-bps:10000;const numerator=mode==='margin'?cost*10000:cost*(10000+bps);const price=Math.floor((numerator+Math.floor(den/2))/den);if(price>100000000)throw Error();$('price').value=(price/100).toFixed(2).replace('.',',');text($('price-hint'),'Preço sugerido: '+money(price)+' · ganho bruto por unidade: '+money(price-cost));}catch{$('price').value='';text($('price-hint'),'Informe custo e percentual válidos. Margem sobre venda precisa ser menor que 100%.')}}
for(const id of ['price-mode','price-percent','cost'])$(id).addEventListener(id==='price-mode'?'change':'input',pricePreview);
// NF-e preview never transmits the file; confirmation creates a normal local purchase.
let xmlDraft=null,xmlSeq=0,xmlRows=[];
const oneChild=(parent,name,optional=false)=>{const nodes=[...parent.children].filter(x=>x.localName===name);if(nodes.length!==1){if(optional&&!nodes.length)return null;throw Error('XML inválido: '+name+'.')}return nodes[0]};
const xmlText=(parent,name,limit=120,optional=false)=>{const n=oneChild(parent,name,optional);if(!n)return '';const v=n.textContent.trim();if(v.length>limit||(!optional&&!v))throw Error('Campo XML inválido: '+name+'.');return v};
function xmlScaled(raw,multiplier,round=false){
 if(!/^\d{1,14}(\.\d{1,10})?$/.test(raw))throw Error('Valor decimal inválido no XML.');
 const [w,f='']=raw.split('.'),den=10n**BigInt(f.length),num=BigInt(w+f)*BigInt(multiplier);
 if(!round&&num%den!==0n)return null;
 const result=(num+(round?den/2n:0n))/den;if(result>100000000n)throw Error('Valor XML acima do limite do piloto.');return Number(result)
}
function parseNfe(raw){
 if(typeof raw!=='string'||raw.length>2*1024*1024||/<!\s*(?:DOCTYPE|ENTITY)/i.test(raw))throw Error('XML não aceito: tamanho ou declaração externa inválida.');
 const doc=new DOMParser().parseFromString(raw,'application/xml');if(doc.querySelector('parsererror'))throw Error('XML malformado.');
 const root=doc.documentElement;if(!['NFe','nfeProc'].includes(root.localName))throw Error('Selecione XML de NF-e, não DANFE ou evento.');
 const nfe=root.localName==='NFe'?root:oneChild(root,'NFe'),inf=oneChild(nfe,'infNFe');
 const key=(inf.getAttribute('Id')||'').replace(/^NFe/,'');if(!/^\d{44}$/.test(key))throw Error('Chave NF-e ausente ou inválida.');
 const protocol=root.localName==='nfeProc'?oneChild(root,'protNFe',true):null;
 if(protocol){const ch=xmlText(oneChild(protocol,'infProt'),'chNFe',44);if(ch!==key)throw Error('Chave do protocolo divergente.')}
 const supplier=xmlText(oneChild(inf,'emit'),'xNome',120),details=[...inf.children].filter(x=>x.localName==='det');
 if(!details.length||details.length>99)throw Error('XML deve ter de 1 a 99 itens nesta etapa.');
 const seen=new Set(),items=details.map(det=>{
  const line=det.getAttribute('nItem');if(!/^[1-9]\d{0,2}$/.test(line||'')||seen.has(line))throw Error('Número de item inválido ou repetido.');seen.add(line);
  const prod=oneChild(det,'prod'),code=xmlText(prod,'cProd',64),name=xmlText(prod,'xProd',120),ean=xmlText(prod,'cEAN',14,true),u=xmlText(prod,'uCom',8).toUpperCase(),rawQ=xmlText(prod,'qCom',25),rawPrice=xmlText(prod,'vUnCom',25),total=xmlScaled(xmlText(prod,'vProd',25),100,true);
  let unit=null,q=null,cost=null;if(['UN','UND','UNID','PC','PÇ'].includes(u)){unit='un';q=xmlScaled(rawQ,1000);cost=xmlScaled(rawPrice,100,true)}else if(u==='KG'){unit='kg';q=xmlScaled(rawQ,1000);cost=xmlScaled(rawPrice,100,true)}else if(u==='G'){unit='kg';q=xmlScaled(rawQ,1);cost=xmlScaled(rawPrice,100000,true)}
  else{xmlScaled(rawQ,1,true);xmlScaled(rawPrice,100,true)}
  if(q!==null&&(q<1||q>1000000))q=null;
  return {line,code,name,query:/^\d{8,14}$/.test(ean)?ean:code,u,rawQ,rawPrice,total,unit,q,cost}
 });
 return {key,supplier,items,total:items.reduce((a,x)=>a+x.total,0)}
}
function clearXml(){xmlSeq++;xmlDraft=null;xmlRows=[];$('xml-file').value='';$('xml-preview').hidden=true;$('xml-apply').disabled=true;text($('xml-note'),'')}
async function searchXmlRow(row){
 const seq=++row.seq;const rows=await api('catalog?q='+encodeURIComponent(row.query.value));if(seq!==row.seq||!xmlRows.includes(row))return;
 row.options=new Map(rows.map(p=>[p.id,p]));row.select.replaceChildren(new Option('Selecione o produto',''),...rows.map(p=>new Option(p.name+' · '+p.sku+' · '+unitOf(p),p.id)));row.picked=null;row.q.value='';row.cost.value='';row.q.disabled=true;row.cost.disabled=true;xmlReview()
}
function xmlSelect(row){
 const p=row.options.get(row.select.value);row.picked=p||null;row.q.disabled=!p;row.cost.disabled=!p;
 const compatible=p&&row.item.unit===unitOf(p);row.q.value=compatible&&row.item.q!==null?editQty(row.item.q):'';row.cost.value=compatible&&row.item.cost!==null?(row.item.cost/100).toFixed(2).replace('.',','):'';
 text(row.note,!p?'Selecione o vínculo.':compatible?'Unidade compatível. Revise quantidade e custo.':'Unidade diferente ou não reconhecida: informe a conversão e custo manualmente.');xmlReview()
}
function xmlReview(){
 if(!xmlDraft){$('xml-apply').disabled=true;return}
 let total=0,valid=true,ids=new Set(),warn=0;
 for(const row of xmlRows){
  if(!row.picked){valid=false;continue}
  let q,cost;try{q=number(row.q.value,3);cost=number(row.cost.value);if(q<1||q>1000000||cost<0||cost>100000000)throw Error()}catch{valid=false;continue}
  if(ids.has(row.picked.id))valid=false;ids.add(row.picked.id);
  const subtotal=Math.floor((q*cost+500)/1000);if(subtotal!==row.item.total)warn++;total+=subtotal
 }
 text($('xml-summary'),'Entrada estimada: '+money(total)+' · XML: '+money(xmlDraft.total)+(warn?' · '+warn+' item(ns) com diferença por conversão ou arredondamento. Revise antes de confirmar.':'')+(valid?'':' · Vincule cada item a um produto diferente e revise os valores.'));
 $('xml-apply').disabled=!valid||!!pending||busy||total>100000000
}
function drawXml(d){
 xmlRows=[];text($('xml-supplier'),d.supplier);text($('xml-key'),d.key);text($('xml-total'),money(d.total));$('xml-preview').hidden=false;
 const box=$('xml-lines');box.replaceChildren();
 for(const item of d.items){const line=el('div',undefined,'xml-line'),info=el('div');info.append(el('strong',item.line+' · '+item.name),el('small','XML: '+item.rawQ+' '+item.u+' · custo '+item.rawPrice+' · total '+money(item.total)));
  const find=el('div',undefined,'xml-search'),query=el('input'),search=el('button','Buscar vínculo'),select=el('select'),note=el('small','Selecione o vínculo.','hint-inline'),q=el('input'),cost=el('input'),qBox=el('div'),cBox=el('div');
  query.value=item.query;query.setAttribute('aria-label','Buscar produto XML '+item.line);select.setAttribute('aria-label','Vincular produto XML '+item.line);select.add(new Option('Selecione o produto',''));q.inputMode='decimal';q.disabled=true;q.setAttribute('aria-label','Quantidade XML '+item.line);cost.inputMode='decimal';cost.disabled=true;cost.setAttribute('aria-label','Custo XML '+item.line);
  find.append(query,search);qBox.append(el('label','Quantidade na unidade cadastrada'),q);cBox.append(el('label','Custo unitário (R$)'),cost);
  const row={item,query,select,note,q,cost,picked:null,options:new Map(),seq:0};
  search.onclick=safe(()=>searchXmlRow(row));query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();safe(()=>searchXmlRow(row))()}};select.onchange=()=>xmlSelect(row);q.oninput=xmlReview;cost.oninput=xmlReview;
  line.append(info,find,select,note,qBox,cBox);box.append(line);xmlRows.push(row)
 }
 xmlReview()
}
$('xml-file').onchange=safe(async()=>{let seq=++xmlSeq,f=$('xml-file').files[0];xmlDraft=null;xmlRows=[];$('xml-preview').hidden=true;$('xml-apply').disabled=true;if(!f)return;try{if(f.size>2*1024*1024)throw Error('Arquivo acima de 2 MB.');const d=parseNfe(await f.text());if(seq!==xmlSeq)return;xmlDraft=d;text($('xml-note'),'XML lido localmente. Nenhum item foi lançado.');drawXml(d)}catch(e){if(seq===xmlSeq)text($('xml-note'),e.message);throw e}});
$('xml-clear').onclick=clearXml;
$('xml-apply').onclick=safe(()=>{xmlReview();if(!xmlDraft||$('xml-apply').disabled)return;if(purchaseCart.size)throw Error('Finalize ou limpe a entrada atual antes de incluir o XML.');if(!confirm('Incluir os itens revisados do XML no rascunho de entrada? Nada será gravado até confirmar a compra.'))return;
 for(const row of xmlRows){let p=row.picked;purchaseCart.set(p.id,{...p,qty:number(row.q.value,3),unitCost:number(row.cost.value),updateCost:false})}
 $('supplier').value=xmlDraft.supplier;$('document').value=xmlDraft.key;drawPurchases();clearXml();$('xml-panel').open=false;feedback('XML incluido no rascunho. Confira a entrada e confirme para gravar.')
});
function purchaseLotEditor(x){x.lots||=[];const d=el('details',undefined,'purchase-lots');d.open=!!x.lotsOpen;d.ontoggle=()=>{x.lotsOpen=d.open};d.append(el('summary','Lotes opcionais · '+x.lots.length));const body=el('div');d.append(body);for(const [i,l] of x.lots.entries()){const row=el('div',undefined,'row'),code=el('input'),expiry=el('input'),q=el('input');code.maxLength=60;code.value=l.code;code.placeholder='Código do lote';code.setAttribute('aria-label','Lote '+(i+1)+' '+x.name);code.oninput=()=>{l.code=code.value};expiry.type='date';expiry.value=l.expiry;expiry.setAttribute('aria-label','Validade lote '+(i+1)+' '+x.name);expiry.oninput=()=>{l.expiry=expiry.value};q.inputMode='decimal';q.value=l.qtyText;q.placeholder='Qtd. '+unitOf(x);q.setAttribute('aria-label','Quantidade lote '+(i+1)+' '+x.name);q.oninput=()=>{l.qtyText=q.value};const remove=el('button','Remover lote','secondary');remove.onclick=()=>{x.lots.splice(i,1);x.lotsOpen=true;drawPurchases()};row.append(code,expiry,q,remove);body.append(row)}const add=el('button','Adicionar lote','secondary');add.disabled=x.lots.length>=12;add.onclick=()=>{x.lots.push({code:'',expiry:'',qtyText:x.lots.length?'':editQty(x.qty)});x.lotsOpen=true;drawPurchases()};body.append(add,el('p','Informe código e quantidade; validade é opcional. Você pode deixar parte da entrada sem lote.','hint-inline'));return d}
function purchaseLotPayload(x){let total=0,seen=new Set();const lots=(x.lots||[]).map(l=>{const code=l.code.trim(),qty=number(l.qtyText,3),key=code.toLowerCase();if(!code||seen.has(key)||qty<=0)throw Error('Revise códigos e quantidades dos lotes de '+x.name+'.');seen.add(key);total+=qty;return {code,expiry:l.expiry,qty}});if(total>x.qty)throw Error('Lotes excedem a quantidade recebida de '+x.name+'.');return lots}
function drawPurchases(){const box=$('purchase-items');box.replaceChildren();let total=0;for(const x of purchaseCart.values()){let row=el('div',undefined,'purchase-line');let amount=el('strong',x.name),qbox=el('div'),cbox=el('div'),ql=el('label','Qtd. '+unitOf(x)),cl=el('label','Custo R$/'+unitOf(x)),q=el('input'),c=el('input');q.value=editQty(x.qty);c.value=(x.unitCost/100).toFixed(2).replace('.',',');q.inputMode='decimal';c.inputMode='decimal';q.setAttribute('aria-label','Quantidade '+x.name);c.setAttribute('aria-label','Custo '+x.name);q.onchange=safe(()=>{const v=number(q.value,3);if(v<1||v>1000000)throw Error('Quantidade inválida.');x.qty=v;drawPurchases()});c.onchange=safe(()=>{const v=number(c.value);if(v<0||v>100000000)throw Error('Custo inválido.');x.unitCost=v;drawPurchases()});qbox.append(ql,q);cbox.append(cl,c);let remove=el('button','×');remove.setAttribute('aria-label','Remover entrada '+x.name);remove.onclick=()=>{purchaseCart.delete(x.id);drawPurchases()};let update=el('label',undefined,'update'),check=el('input');check.type='checkbox';check.checked=x.updateCost;check.onchange=()=>{x.updateCost=check.checked};const sub=Math.floor((x.qty*x.unitCost+500)/1000);update.append(check,document.createTextNode(' Atualizar custo cadastrado · '+money(sub)));row.append(amount,qbox,cbox,remove,update);box.append(row,purchaseLotEditor(x));total+=sub;}text($('purchase-total'),money(total));$('purchase-save').disabled=!purchaseCart.size}
async function loadPurchaseCatalog(){let n=++purchaseSeq,rows=await api('catalog?q='+encodeURIComponent($('purchase-search').value));if(n!==purchaseSeq)return;let box=$('purchase-catalog');box.replaceChildren();for(const p of rows){const r=el('div',undefined,'item'),intro=el('div');intro.append(el('strong',p.name),el('small',p.sku+' · saldo '+withUnit(p.stock,p)));const button=el('button','Incluir');button.onclick=()=>{if(!purchaseCart.has(p.id))purchaseCart.set(p.id,{...p,qty:1000,unitCost:p.cost,updateCost:false});drawPurchases()};r.append(intro,el('span',priceUnit(p.cost,p),'amount'),button);box.append(r)}}
$('purchase-search').oninput=safe(loadPurchaseCatalog);$('purchase-clear').onclick=()=>{if(!pending&&confirm('Limpar itens da entrada?')){purchaseCart.clear();drawPurchases()}};
$('purchase-save').onclick=safe(async()=>{let data={supplier:$('supplier').value,document:$('document').value,items:[...purchaseCart.values()].map(x=>({id:x.id,qty:x.qty,unitCost:x.unitCost,revision:x.revision,updateCost:x.updateCost,lots:purchaseLotPayload(x)}))};if(!confirm('Registrar esta entrada e movimentar o estoque?'))return;let r=await cmd('purchase',data);if(!r)return;purchaseCart.clear();drawPurchases();$('document').value='';await loadPurchaseHistory();await loadPurchaseCatalog();await loadCatalog();feedback('Entrada registrada. Custo total '+money(r.total)+'; preço de venda preservado.')});
function today(){let parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());let f=k=>parts.find(x=>x.type===k).value;return f('year')+'-'+f('month')+'-'+f('day')}
for(const id of ['purchase-from','purchase-to','report-from','report-to','stock-from','stock-to','return-from','return-to','quote-from','quote-to'])$(id).value=today();
function displayDate(s){return new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}).format(new Date(s))}
// Customer accounts and settlement: local manual records only.
let creditPick=null,creditSeq=0,creditAccountSeq=0;
async function loadCreditPicker(){
 const seq=++creditPaySeq,rows=await api('customers?q='+encodeURIComponent($('credit-pay-search').value));if(seq!==creditPaySeq)return;
 const old=creditPayPick?.id;creditPayOptions=new Map(rows.map(x=>[x.id,x]));$('credit-pay-customer').replaceChildren(new Option('Selecione o cliente',''),...rows.map(x=>new Option(x.name+' · '+x.id.slice(0,8).toUpperCase(),x.id)));
 creditPayPick=creditPayOptions.get(old)||null;if(creditPayPick)$('credit-pay-customer').value=old;creditPayInfo()
}
function creditPayInfo(){text($('credit-pay-balance'),creditPayPick?'Saldo atual: '+money(creditPayPick.balance):'Selecione o cliente. Cadastre novos clientes no Caderninho Digital.');drawPayment()}
$('credit-pay-search').oninput=safe(loadCreditPicker);$('credit-pay-customer').onchange=()=>{creditPayPick=creditPayOptions.get($('credit-pay-customer').value)||null;creditPayInfo()};$('credit-pay-due').oninput=drawPayment;
async function loadCreditList(){
 const seq=++creditSeq,q=new URLSearchParams({q:$('credit-search').value,pending:$('credit-pending').checked?'1':'0'}),rows=await api('customers?'+q);if(seq!==creditSeq)return;
 const box=$('credit-list');box.replaceChildren();for(const x of rows){const row=el('div',undefined,'item'),meta=el('div'),b=el('button','Selecionar');meta.append(el('strong',x.name),el('small',x.id.slice(0,8).toUpperCase()+(x.phone?' · '+x.phone:'')));b.onclick=safe(()=>selectCredit(x.id));row.append(meta,el('strong',money(x.balance),'amount'),b);box.append(row)}
 if(!rows.length)box.append(el('p','Nenhum cliente encontrado.'));
}
function debtTitle(x){return x.origin==='opening'?'Saldo anterior '+x.id.slice(0,8).toUpperCase():'Compra '+x.sale.slice(0,8).toUpperCase()}
function creditPreview(){let amount=0;try{amount=number($('credit-amount').value)}catch{}$('credit-settle').disabled=!creditPick||!state?.current||amount<=0||amount>creditPick.balance||!!pending||busy}
async function selectCredit(id){
 const seq=++creditAccountSeq;creditPick=null;$('credit-detail').hidden=true;$('credit-print-button').disabled=true;text($('credit-selected'),'Consultando cliente…');
 const r=await api('credit-account?id='+encodeURIComponent(id));if(seq!==creditAccountSeq)return;
 creditPick=r;$('credit-detail').hidden=false;$('credit-print-button').disabled=false;text($('credit-selected'),r.customer.name+' · '+r.customer.id.slice(0,8).toUpperCase());text($('credit-balance'),money(r.balance));
 function debt(x,settled){return itemLine(debtTitle(x),(x.origin==='opening'?'Corte '+quoteDate(x.cutoff):displayDate(x.at))+' · Venc. '+(x.due_on?quoteDate(x.due_on):'não informado')+' · Origem '+money(x.principal)+' · Recebido '+money(x.paid)+(x.credited?' · Abatido '+money(x.credited):'')+(x.refunded_paid?' · Reembolsado '+money(x.refunded_paid):'')+(x.reversed?' · Estornado '+money(x.reversed):''),settled?(x.origin==='opening'&&x.principal===0?'Encerrado por correção':'Quitado'):money(x.balance))}
 $('credit-open-items').replaceChildren(...(r.outstanding.length?r.outstanding.map(x=>debt(x,false)):[el('p','Nenhuma dívida em aberto.')]));
 $('credit-settled-items').replaceChildren(...(r.settled.length?r.settled.map(x=>debt(x,true)):[el('p','Nenhuma dívida quitada.')]));
 $('credit-receipts').replaceChildren(...(r.receipts.length?r.receipts.map(x=>itemLine('Recebimento '+x.id.slice(0,8).toUpperCase(),displayDate(x.at)+' · '+labels[x.method]+' · '+x.terminal+(x.refunded?' · Reembolsado '+money(x.refunded):'')+(x.opening_reversed?' · Estorno saldo anterior '+money(x.opening_reversed):''),money(x.amount))):[el('p','Nenhum recebimento.')]));
 $('credit-refunds').replaceChildren(...(r.refunds?.length?r.refunds.map(x=>itemLine('Reembolso '+x.id.slice(0,8).toUpperCase(),displayDate(x.at)+' · '+x.reason,money(x.amount))):[el('p','Nenhum reembolso de recebimento.')]));
 text($('credit-limit-note'),(r.truncatedOpen?'Exibindo 200 dívidas em aberto. O saldo contempla todas. ':'')+(!state?.current?'Abra o caixa atual para registrar recebimento.':''));
 const panel=$('opening-credit-panel');panel.hidden=state?.role!=='admin';panel.open=false;const o=r.opening;$('opening-credit-new').hidden=!!o;$('opening-credit-existing').hidden=!o;$('opening-credit-amount').value='';$('opening-credit-cutoff').value=today();$('opening-credit-due').value='';$('opening-credit-reference').value='';$('opening-credit-save').disabled=!!state?.entitlement?.readOnly;
 if(o){text($('opening-credit-info'),'Corte '+quoteDate(o.cutoff)+' · Inicial '+money(o.initial_principal)+' · Origem atual '+money(o.principal)+' · Recebido '+money(o.paid));$('opening-credit-corrected').value=(o.principal/100).toFixed(2).replace('.',',');$('opening-credit-reason').value='';$('opening-credit-correct').disabled=!!state?.entitlement?.readOnly;$('opening-credit-history').replaceChildren(...(r.openingAdjustments||[]).map(a=>itemLine(a.reason,displayDate(a.at)+' · '+a.operator,money(a.delta))))}
 const reversalPanel=$('opening-reversal-panel');reversalPanel.hidden=state?.role!=='admin'||!(r.receipts||[]).some(x=>x.opening_available>0);reversalPanel.open=false;$('opening-reversal-receipt').replaceChildren(new Option('Selecione o recebimento',''),...(r.receipts||[]).filter(x=>x.opening_available>0).map(x=>new Option(x.id.slice(0,8).toUpperCase()+' · '+displayDate(x.at)+' · '+labels[x.method]+' · Disponível '+money(x.opening_available),x.id)));$('opening-reversal-kind').value='correction';$('opening-reversal-amount').value='';$('opening-reversal-reason').value='';reversalPreview();
 $('opening-reversal-history').replaceChildren(...((r.openingReversals||[]).length?r.openingReversals.map(x=>itemLine(x.kind==='correction'?'Correção de lançamento':'Devolução registrada',displayDate(x.at)+' · '+labels[x.method]+' · '+x.reason,money(x.amount))):[el('p','Nenhum estorno de saldo anterior.')]));
 $('credit-amount').value='';$('credit-full').disabled=!r.balance;creditPreview()
}
$('opening-credit-save').onclick=safe(async()=>{if(!creditPick||state?.role!=='admin'||creditPick.opening)return;const c=creditPick.customer,amount=number($('opening-credit-amount').value),cutoff=$('opening-credit-cutoff').value,dueOn=$('opening-credit-due').value,reference=$('opening-credit-reference').value;if(amount<=0||!cutoff||cutoff>today())throw Error('Informe saldo positivo e data de corte válida.');if(!confirm('Registrar '+money(amount)+' de saldo anterior do cliente '+c.name+' · '+c.id.slice(0,8).toUpperCase()+'? Confirme que os pagamentos anteriores já foram descontados. Não movimentará vendas, estoque ou caixa.'))return;await cmd('opening-credit',{customer:c.id,amount,cutoff,dueOn,reference,confirmed:true});await loadCreditList();await selectCredit(c.id);feedback('Saldo anterior registrado sem movimentar vendas, estoque ou caixa.')});
$('opening-credit-correct').onclick=safe(async()=>{if(!creditPick?.opening||state?.role!=='admin')return;const c=creditPick.customer,o=creditPick.opening,principal=number($('opening-credit-corrected').value),reason=$('opening-credit-reason').value.trim();if(!reason||principal<o.paid||principal===o.principal)throw Error('Informe motivo e total corrigido válido, não inferior ao já recebido.');if(!confirm('Corrigir origem de '+money(o.principal)+' para '+money(principal)+'? O histórico e os recebimentos serão preservados.'))return;await cmd('opening-credit-adjust',{customer:c.id,opening:o.id,expectedPrincipal:o.principal,expectedPaid:o.paid,principal,reason,confirmed:true});await loadCreditList();await selectCredit(c.id);feedback('Saldo anterior corrigido com histórico preservado.')});
function reversalPreview(){const r=creditPick?.receipts?.find(x=>x.id===$('opening-reversal-receipt').value),kind=$('opening-reversal-kind').value;let a=0;try{a=number($('opening-reversal-amount').value)}catch{}const allowed=kind==='correction'?r?.original_open:!!state?.current;text($('opening-reversal-note'),!r?'Escolha o recebimento de saldo anterior.':!allowed?(kind==='correction'?'Turno original encerrado: não pode ser corrigido.':'Abra o caixa atual para registrar a devolução feita fora do sistema.'):'Limite disponível: '+money(r.opening_available)+' · '+labels[r.method]);$('opening-reversal-save').disabled=state?.role!=='admin'||!!state?.entitlement?.readOnly||!r||!allowed||a<=0||a>r.opening_available||!$('opening-reversal-reason').value.trim()||!!pending||busy;}
$('opening-reversal-receipt').onchange=()=>{const r=creditPick?.receipts?.find(x=>x.id===$('opening-reversal-receipt').value);$('opening-reversal-amount').value=r?(r.opening_available/100).toFixed(2).replace('.',','):'';reversalPreview()};
$('opening-reversal-kind').onchange=reversalPreview;$('opening-reversal-amount').oninput=reversalPreview;$('opening-reversal-reason').oninput=reversalPreview;
$('opening-reversal-save').onclick=safe(async()=>{if($('opening-reversal-save').disabled||!creditPick||state?.role!=='admin')return;const r=creditPick.receipts.find(x=>x.id===$('opening-reversal-receipt').value),customer=creditPick.customer.id,kind=$('opening-reversal-kind').value,amount=number($('opening-reversal-amount').value),reason=$('opening-reversal-reason').value.trim();if(!confirm(kind==='correction'?'Confirma que '+money(amount)+' foi lançado incorretamente no turno original ainda aberto? O saldo será reaberto e o caixa corrigido.':'Confirma que '+money(amount)+' já foi devolvido pela forma original fora do sistema? Será registrado no caixa atual, sem novo pagamento.'))return;await cmd('opening-credit-reverse',{customer,receipt:r.id,opening:r.opening,amount,expectedAvailable:r.opening_available,kind,reason,confirmed:true,...(kind==='refund'?{shift:shift()}:{})});await refresh();await loadCreditList();await selectCredit(customer);feedback('Estorno de saldo anterior registrado. Histórico e caixa conciliados.')});
$('credit-search').oninput=safe(loadCreditList);$('credit-pending').onchange=safe(loadCreditList);
$('credit-create').onclick=safe(async()=>{let r=await cmd('customer',{name:$('credit-name').value,phone:$('credit-phone').value});$('credit-name').value='';$('credit-phone').value='';$('credit-search').value=r.name;$('credit-pending').checked=false;await loadCreditList();await selectCredit(r.id);feedback('Cliente cadastrado.')});
$('credit-amount').oninput=creditPreview;$('credit-full').onclick=()=>{if(creditPick){$('credit-amount').value=(creditPick.balance/100).toFixed(2).replace('.',',');creditPreview()}};
$('credit-settle').onclick=safe(async()=>{if(!creditPick||$('credit-settle').disabled)return;const customer=creditPick.customer.id,amount=number($('credit-amount').value);if(!confirm('Registrar recebimento manual de '+money(amount)+' de '+creditPick.customer.name+'? O valor abaterá as dívidas mais antigas.'))return;
 $('credit-settle').disabled=true;try{await cmd('credit-receipt',{customer,shift:shift(),expectedBalance:creditPick.balance,amount,method:$('credit-receipt-method').value});await refresh();await loadCreditList();await selectCredit(customer);feedback('Recebimento registrado. Saldo e histórico atualizados.')}finally{creditPreview()}});
$('credit-print-button').onclick=()=>{if(!creditPick)return;const r=creditPick,box=$('credit-print');box.replaceChildren(el('h1',state.store+' · AnnA Commerce'),el('h2','EXTRATO PARTICULAR DO CLIENTE'),el('p',r.customer.name+' · '+r.customer.id.slice(0,8).toUpperCase()),el('h2','Saldo em aberto: '+money(r.balance)),...r.outstanding.map(x=>el('p',debtTitle(x)+' · Venc. '+(x.due_on?quoteDate(x.due_on):'não informado')+' · Saldo '+money(x.balance))),...(r.truncatedOpen?[el('p','Extrato limitado às 200 dívidas mais antigas. Saldo inclui todas.')]:[]),el('h3','Recebimentos recentes'),...r.receipts.map(x=>el('p',displayDate(x.at)+' · '+labels[x.method]+' · '+money(x.amount)+(x.refunded?' · Reembolsado '+money(x.refunded):''))),el('p','Total reembolsado de recebimentos: '+money(r.refundedPaid||0)),el('p','Estornos de saldo anterior: '+money(r.openingReversed||0)),...(r.openingReversals||[]).map(x=>el('p',displayDate(x.at)+' · '+(x.kind==='correction'?'Correção':'Devolução registrada')+' · '+money(x.amount))),el('p','Documento gerencial particular. Compartilhe somente com o titular.'));document.body.classList.add('printing-credit');box.hidden=false;try{window.print()}finally{box.hidden=true;document.body.classList.remove('printing-credit')}};
let quoteCart=new Map(),quotePick=null,quoteSeq=0,quoteHistorySeq=0,quoteSelectSeq=0;
const quoteStates={open:'Válido',expired:'Vencido',cancelled:'Cancelado',converted:'Convertido em venda'};
async function loadQuoteCatalog(){
 const seq=++quoteSeq,rows=await api('catalog?q='+encodeURIComponent($('quote-search').value));if(seq!==quoteSeq)return;
 const box=$('quote-catalog');box.replaceChildren();
 for(const p of rows){const row=el('div',undefined,'item'),intro=el('div'),b=el('button','Incluir');intro.append(el('strong',p.name),el('small',p.sku+' · '+priceUnit(p.price,p)));b.onclick=()=>{if(!quoteCart.has(p.id))quoteCart.set(p.id,{...p,qty:unitOf(p)==='kg'?0:1000});drawQuoteCart()};row.append(intro,b);box.append(row)}
 if(!rows.length)box.append(el('p','Nenhum produto encontrado.'));
}
function drawQuoteCart(){
 const box=$('quote-items');box.replaceChildren();let total=0,valid=quoteCart.size>0;
 for(const x of quoteCart.values()){
  const row=el('div',undefined,'item quote-item'),meta=el('div'),q=el('input'),remove=el('button','×');
  meta.append(el('strong',x.name),el('small',priceUnit(x.price,x)+' · '+unitOf(x)));q.inputMode='decimal';q.value=x.qty?editQty(x.qty):'';q.setAttribute('aria-label','Quantidade orçamento '+x.name);
  q.onchange=safe(()=>{const v=number(q.value,3);if(v<1||v>1000000){q.value=x.qty?editQty(x.qty):'';throw Error('Quantidade inválida.')}x.qty=v;drawQuoteCart()});remove.setAttribute('aria-label','Remover orçamento '+x.name);remove.onclick=()=>{quoteCart.delete(x.id);drawQuoteCart()};let sub=Math.floor((x.qty*x.price+500)/1000);total+=sub;valid=valid&&x.qty>0;row.append(meta,q,el('strong',money(sub),'amount'),remove);box.append(row)
 }
 text($('quote-total'),money(total));$('quote-save').disabled=!valid||total<=0||total>100000000||!!pending||busy
}
$('quote-search').oninput=safe(loadQuoteCatalog);$('quote-clear').onclick=()=>{if(!pending&&confirm('Limpar o rascunho de orçamento?')){quoteCart.clear();drawQuoteCart()}};
$('quote-save').onclick=safe(async()=>{if($('quote-save').disabled)return;const days=Number($('quote-days').value);if(!Number.isSafeInteger(days)||days<1||days>30)throw Error('Informe validade de 1 a 30 dias.');const r=await cmd('quote',{customer:$('quote-customer').value,days,items:[...quoteCart.values()].map(x=>({id:x.id,qty:x.qty,revision:x.revision}))});quoteCart.clear();drawQuoteCart();$('quote-customer').value='';await loadQuoteHistory();await selectQuote(r.id);feedback('Orçamento salvo. Nenhum estoque ou caixa movimentado.')});
async function loadQuoteHistory(){
 const seq=++quoteHistorySeq,q=new URLSearchParams({start:$('quote-from').value,end:$('quote-to').value,code:$('quote-code').value.trim()}),r=await api('quotes?'+q);if(seq!==quoteHistorySeq)return;
 const box=$('quote-history-list');box.replaceChildren();text($('quote-list-note'),r.truncated?'200 registros mais recentes. Reduza o período ou filtre pelo código.':r.rows.length+' orçamento(s).');
 for(const x of r.rows){const row=el('div',undefined,'item'),meta=el('div'),b=el('button','Selecionar');meta.append(el('strong',x.id.slice(0,8).toUpperCase()+' · '+(x.customer||'Sem referência')),el('small',quoteStates[x.status]+' · Até '+x.expiresOn.split('-').reverse().join('/')));b.onclick=safe(()=>selectQuote(x.id));row.append(meta,el('strong',money(x.total),'amount'),b);box.append(row)}
 if(!r.rows.length)box.append(el('p','Nenhum orçamento encontrado.'))
}
function quoteDate(iso){return iso.split('-').reverse().join('/')}
async function selectQuote(id){
 const seq=++quoteSelectSeq;quotePick=null;$('quote-detail').hidden=true;text($('quote-selected'),'Consultando orçamento…');const q=await api('quote-detail?id='+encodeURIComponent(id));if(seq!==quoteSelectSeq)return;
 quotePick=q;$('quote-detail').hidden=false;text($('quote-selected'),q.id.slice(0,8).toUpperCase()+' · '+quoteStates[q.status]+' · '+(q.customer||'Sem referência')+' · Até '+quoteDate(q.expiresOn));
 $('quote-detail-items').replaceChildren(...q.items.map(x=>itemLine(x.name,withUnit(x.qty,x)+' · '+priceUnit(x.price,x)+(x.current?'':' · cadastro alterado'),money(x.total))),itemLine('Total','Orçamento gerencial',money(q.total)));
 text($('quote-detail-note'),q.status==='converted'?'Venda '+q.sale.slice(0,8).toUpperCase():q.status==='cancelled'?'Motivo: '+q.reason:q.convertible?'Pronto para converter quando o caixa estiver aberto.':'Orçamento vencido ou com cadastro alterado. Gere um novo.');
 $('quote-convert').disabled=!q.convertible;$('quote-cancel').disabled=state?.role==='cashier'||!['open','expired'].includes(q.status);$('quote-cancel-reason').disabled=$('quote-cancel').disabled;$('quote-cancel-reason').value=''
}
$('quote-history').onclick=safe(loadQuoteHistory);$('quote-code').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();safe(loadQuoteHistory)()}};
$('quote-convert').onclick=safe(async()=>{if(!quotePick||$('quote-convert').disabled)return;ensureCartEditable();if(!state?.current)throw Error('Abra o caixa antes de converter. O orçamento permanece salvo.');if(cart.size)throw Error('Finalize ou limpe a venda atual antes de carregar um orçamento.');const q=await api('quote-detail?id='+encodeURIComponent(quotePick.id));if(!q.convertible)throw Error('Orçamento alterado ou vencido. Consulte novamente.');if(!confirm('Carregar os itens deste orçamento na venda? O orçamento só será convertido após confirmar o recebimento.'))return;for(const x of q.items){cart.set(x.id,{...x});lastId=x.id}quoteLink=q.id;show('sale');drawCart();feedback('Orçamento carregado. Confira e receba a venda.')});
$('quote-unlink').onclick=safe(()=>{if(pending||busy)throw Error('Aguarde a operação atual.');if(confirm('Desvincular os itens? O orçamento continuará salvo e os itens permanecerão no carrinho.')){quoteLink=null;drawCart();feedback('Orçamento desvinculado.')}})
$('quote-cancel').onclick=safe(async()=>{if(!quotePick||$('quote-cancel').disabled)return;const reason=$('quote-cancel-reason').value.trim(),id=quotePick.id;if(!reason)throw Error('Informe o motivo.');if(!confirm('Cancelar orçamento sem excluir o histórico?'))return;await cmd('quote-cancel',{quote:id,reason});await loadQuoteHistory();await selectQuote(id);feedback('Orçamento cancelado; histórico preservado.')});
$('quote-print-button').onclick=()=>{if(!quotePick)return;const q=quotePick,box=$('quote-print');box.replaceChildren(el('h1',state.store+' · AnnA Commerce'),el('h2','ORÇAMENTO '+q.id.slice(0,8).toUpperCase()),el('p','Cliente: '+(q.customer||'Sem referência')),el('p','Validade até '+quoteDate(q.expiresOn)+' · '+quoteStates[q.status]),...q.items.map(x=>el('p',withUnit(x.qty,x)+' × '+x.name+' · '+priceUnit(x.price,x)+' = '+money(x.total))),el('h2','Total: '+money(q.total)),el('p','Orçamento gerencial, não fiscal. Não reserva estoque, não comprova pagamento.'));document.body.classList.add('printing-quote');box.hidden=false;try{window.print()}finally{box.hidden=true;document.body.classList.remove('printing-quote')}};
drawQuoteCart();
// Return operations are compensating records; no original sales are edited or erased.
let returnPick=null,returnSeq=0,returnListSeq=0,returnRows=[],returnPayInputs=new Map();
async function loadReturnList(){
 const seq=++returnListSeq,q=new URLSearchParams({start:$('return-from').value,end:$('return-to').value,code:$('return-code').value.trim()});
 const r=await api('sales-history?'+q);if(seq!==returnListSeq)return;
 text($('return-list-note'),r.truncated?'200 vendas mais recentes. Filtre por código ou período.':r.rows.length+' venda(s) encontrada(s).');
 const box=$('return-list');box.replaceChildren();
 for(const x of r.rows){const row=el('div',undefined,'item'),head=el('div'),b=el('button','Selecionar');head.append(el('strong','Venda '+x.id.slice(0,8).toUpperCase()),el('small',displayDate(x.created_at)+' · '+x.terminal+' · Devolvido '+money(x.refunded)));b.onclick=safe(()=>selectReturn(x.id));row.append(head,el('strong',money(x.total),'amount'),b);box.append(row)}
 if(!r.rows.length)box.append(el('p','Nenhuma venda encontrada.'));
}
function returnCalculation(){
 let items=[],total=0,valid=true;
 for(const v of returnRows){
  let q;try{q=v.q.value.trim()?number(v.q.value,3):0;if(q<0||q>v.remaining)throw Error()}catch{valid=false;continue}
  if(q){let val=Math.floor((v.item.price*(v.item.returned+q)+500)/1000)-Math.floor((v.item.price*v.item.returned+500)/1000);items.push({line:v.item.line,qty:q,restock:v.restock.checked});total+=val}
 }
 return {items,total,valid};
}
function returnPaymentProposal(total){
 let left=total;for(const [method,input] of [...returnPayInputs].sort((a,b)=>Number(b[0]==='fiado')-Number(a[0]==='fiado'))){let max=returnPick.remainingPayments[method],v=Math.min(max,left);input.value=(v/100).toFixed(2).replace('.',',');left-=v}
}
function returnPaymentValues(){
 let payments=[],sum=0,valid=true;
 for(const [method,input] of returnPayInputs){let v;try{v=input.value.trim()?number(input.value):0;if(v<0||v>returnPick.remainingPayments[method])throw Error()}catch{valid=false;continue}if(v)payments.push({method,amount:v});sum+=v}
 return {payments,sum,valid};
}
function returnPreview(propose=false){
 if(!returnPick){$('return-save').disabled=true;return}
 const r=returnCalculation();if(propose)returnPaymentProposal(r.valid?r.total:0);const p=returnPaymentValues();
 text($('return-total'),money(r.total));const open=!!state?.current,cash=p.payments.find(x=>x.method==='dinheiro')?.amount||0,paidRefund=p.payments.some(x=>x.method!=='fiado'&&x.amount>(returnPick.immediateRemaining?.[x.method]||0)),debtFirst=!paidRefund||(p.payments.find(x=>x.method==='fiado')?.amount||0)===(returnPick.creditDebtRemaining||0);
 let msg=!open?'Abra o caixa atual para devolver.':!r.valid?'Revise a quantidade disponível.':!r.items.length?'Informe os itens a devolver.':!p.valid||p.sum!==r.total?'Os estornos devem somar '+money(r.total)+' e respeitar o pagamento original.':!debtFirst?'Abata primeiro o saldo de fiado ainda em aberto.':cash>state.current.expected?'Dinheiro insuficiente no caixa atual.':'Confira o valor e o meio de estorno antes de confirmar.';
 text($('return-note'),msg);$('return-save').disabled=!open||!r.valid||!r.items.length||!p.valid||p.sum!==r.total||!debtFirst||cash>state.current.expected||!$('return-reason').value.trim()||!!pending||busy;
}
async function selectReturn(id){
 const seq=++returnSeq;returnPick=null;$('return-fields').hidden=true;$('return-all').disabled=true;text($('return-selected'),'Consultando venda…');
 const r=await api('sale-detail?id='+encodeURIComponent(id));if(seq!==returnSeq)return;
 returnPick=r;returnRows=[];returnPayInputs=new Map();$('return-fields').hidden=false;text($('return-selected'),'Venda '+r.id.slice(0,8).toUpperCase()+' · '+money(r.total)+' · Já devolvido '+money(r.refunded));$('return-reason').value='';
 const box=$('return-items');box.replaceChildren();
 for(const x of r.items){const remaining=x.qty-x.returned,row=el('div',undefined,'return-line'),meta=el('div');meta.append(el('strong',x.name),el('small','Comprado '+withUnit(x.qty,x)+' · Disponível '+withUnit(remaining,x)+' · '+priceUnit(x.price,x)));const qbox=el('div'),label=el('label','Qtd. '+unitOf(x)),q=el('input');q.inputMode='decimal';q.value='0';q.disabled=!remaining;q.setAttribute('aria-label','Devolver quantidade '+x.name);q.oninput=()=>returnPreview(true);qbox.append(label,q);const checkLabel=el('label',undefined,'update'),check=el('input');check.type='checkbox';check.checked=true;check.disabled=!remaining;checkLabel.append(check,document.createTextNode(' Volta ao estoque'));row.append(meta,qbox,checkLabel);box.append(row);returnRows.push({item:x,q,restock:check,remaining})}
 const pay=$('return-payments');pay.replaceChildren();text($('return-source-note'),('fiado' in r.methods)?'Fiado em aberto: '+money(r.creditDebtRemaining||0)+' · Recebimentos disponíveis para reembolso: '+money(Object.values(r.paidCreditRemaining||{}).reduce((a,b)=>a+b,0))+'. Abata primeiro o saldo em aberto.':'Estorno limitado aos pagamentos registrados.');
 for(const method of ['fiado',...Object.keys(labels).filter(x=>x!=='fiado')]){if(!(method in r.remainingPayments))continue;let max=r.remainingPayments[method],row=el('div',undefined,'return-pay-line'),label=el('label',labels[method]+' (até '+money(max)+')'),input=el('input');input.inputMode='decimal';input.value='0,00';input.disabled=!max;input.setAttribute('aria-label','Estorno '+labels[method]);input.oninput=()=>returnPreview();row.append(label,input);pay.append(row);returnPayInputs.set(method,input)}
 const h=$('return-history');h.replaceChildren(...(r.returns.length?r.returns.map(x=>itemLine('Devolução '+x.id.slice(0,8).toUpperCase(),displayDate(x.at)+' · '+x.reason+' · '+x.terminal,money(x.total))):[el('p','Nenhuma devolução anterior.')]));
 $('return-all').disabled=!returnRows.some(x=>x.remaining>0);returnPreview(true)
}
$('return-search').onclick=safe(loadReturnList);$('return-code').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();safe(loadReturnList)()}};
$('return-all').onclick=()=>{for(const x of returnRows)x.q.value=editQty(x.remaining);returnPreview(true)};
$('return-reason').oninput=()=>returnPreview();
$('return-save').onclick=safe(async()=>{
 if(!returnPick||$('return-save').disabled)return;
 const r=returnCalculation(),p=returnPaymentValues(),sale=returnPick.id;
 if(!confirm('Registrar devolução de '+money(r.total)+'? Confirme o estorno manual e o retorno dos itens selecionados ao estoque.'))return;
 $('return-save').disabled=true;
 try{await cmd('return',{sale,shift:shift(),returnVersion:returnPick.returnVersion,creditVersion:returnPick.creditVersion,expectedTotal:r.total,items:r.items,payments:p.payments,reason:$('return-reason').value});await refresh();await loadReturnList();await selectReturn(sale);feedback('Devolução registrada. Venda original e histórico preservados.')}finally{returnPreview()}
});
// A separate stock area does not interrupt POS or alter prices/sales.
let stockPick=null,stockSeq=0,stockSelectSeq=0,stockHistorySeq=0,stockRows=null;
const stockType={seed:'Saldo inicial',purchase:'Compra',sale:'Venda',adjustment:'Ajuste',count:'Conferência',return:'Devolução',legacy:'Saldo da demonstração anterior'};
async function loadStock(){
 const seq=++stockSeq,rows=await api('catalog?q='+encodeURIComponent($('stock-search').value));
 if(seq!==stockSeq)return;
 const box=$('stock-list');box.replaceChildren();
 for(const p of rows){const r=el('div',undefined,'item'),meta=el('div');meta.append(el('strong',p.name),el('small',p.sku));const bal=el('strong','Saldo '+withUnit(p.stock,p),p.stock<0?'warn amount':'amount'),b=el('button','Conferir');b.onclick=safe(()=>selectStock(p.id));r.append(meta,bal,b);box.append(r)}
 if(!rows.length)box.append(el('p','Nenhum produto encontrado.'));
}
function countPreview(){
 let v;try{v=number($('stock-counted').value,3);if(v<0||v>1000000000)throw Error()}catch{v=null}
 text($('stock-difference'),stockPick&&v!==null?qty(v-stockPick.stock):'—');
 $('stock-count-save').disabled=!stockPick||v===null||!$('stock-count-reason').value.trim()||busy||!!pending;
}
async function selectStock(id){
 const seq=++stockSelectSeq;stockPick=null;$('stock-count-fields').hidden=true;text($('stock-selected'),'Consultando saldo…');
 const r=await api('stock-snapshot?id='+encodeURIComponent(id));if(seq!==stockSelectSeq)return;
 stockPick=r;text($('stock-selected'),r.name+' · '+r.sku+' · Unidade: '+unitOf(r));text($('stock-expected'),qty(r.stock));
 $('stock-counted').value='';$('stock-count-reason').value='';$('stock-count-fields').hidden=false;countPreview();
 $('stock-scope').value='selected';$('stock-csv').disabled=true;await loadStockHistory();
}
$('stock-search').oninput=safe(loadStock);$('stock-counted').oninput=countPreview;$('stock-count-reason').oninput=countPreview;
$('stock-reload').onclick=safe(()=>{if(stockPick)return selectStock(stockPick.id)});
$('stock-count-save').onclick=safe(async()=>{
 if(!stockPick||$('stock-count-save').disabled)return;
 const pick=stockPick,counted=number($('stock-counted').value,3);
 if(counted<0||counted>1000000000)throw Error('Quantidade contada inválida.');
 const delta=counted-pick.stock;
 if(!confirm('Registrar conferência de '+pick.name+'? Saldo: '+withUnit(pick.stock,pick)+' → '+withUnit(counted,pick)+'. '+(delta?'Movimento de '+qty(delta)+'.':'Sem alteração no saldo.')))return;
 $('stock-count-save').disabled=true;
 try{const r=await cmd('stock-count',{id:pick.id,expected:pick.stock,stockVersion:pick.stockVersion,revision:pick.revision,counted,reason:$('stock-count-reason').value});await loadStock();await selectStock(pick.id);feedback('Conferência registrada. '+(r.delta?'Ajuste de '+withUnit(r.delta,pick)+'.':'Saldo confirmado, sem alteração.'))}
 finally{countPreview()}
});
async function loadStockHistory(){
 const seq=++stockHistorySeq;let id=$('stock-scope').value==='selected'&&stockPick?stockPick.id:'';
 const q=new URLSearchParams({start:$('stock-from').value,end:$('stock-to').value,kind:$('stock-kind').value,id});$('stock-csv').disabled=true;
 const r=await api('stock-history?'+q);if(seq!==stockHistorySeq)return;
 stockRows={...r,start:q.get('start'),end:q.get('end')};
 text($('stock-history-note'),r.truncated?'Exibindo os 200 registros mais recentes. Reduza o período ou filtre para consultar os demais.':r.rows.length+' registro(s).'+(r.notice?' '+r.notice:''));
 const box=$('stock-history-list');box.replaceChildren();
 for(const x of r.rows){const row=el('div',undefined,'item stock-history-line'),meta=el('div');meta.append(el('strong',x.name+' · '+(stockType[x.source]||x.source)),el('small',displayDate(x.at)+' · '+x.sku+' · '+x.reason),el('small',(x.operator||'Origem inicial')+(x.terminal?' · '+x.terminal:'')+' · Ref. '+x.source_id.slice(0,8)));if(x.source==='count')meta.append(el('small','Sistema '+qty(x.expected)+' · Contado '+qty(x.counted)));row.append(meta,el('strong',(x.delta>0?'+':'')+withUnit(x.delta,x),x.delta<0?'warn amount':'amount'));box.append(row)}
 if(!r.rows.length)box.append(el('p','Nenhuma movimentação ou conferência nesse período.'));
 $('stock-csv').disabled=!r.rows.length||r.truncated;
}
$('stock-history').onclick=safe(loadStockHistory);
async function loadPurchaseLots(){const q=new URLSearchParams({q:$('lot-search').value,status:$('lot-status').value}),r=await api('purchase-lots?'+q);const labels={expired:'Validade vencida',soon:'Vence em até 30 dias',valid:'Mais de 30 dias',undated:'Sem validade informada'};const box=$('lot-list');box.replaceChildren(...r.rows.map(x=>itemLine(x.name+' · Lote '+x.code,(x.expiry?'Val. '+quoteDate(x.expiry):'Sem validade')+' · '+labels[x.status]+' · '+x.supplier+' · Entrada '+displayDate(x.received_at),withUnit(x.qty,x)+' recebidos')));if(!r.rows.length)box.append(el('p','Nenhum lote de entrada encontrado.'));text($('lot-note'),r.truncated?'Exibindo 200 entradas. Refine a consulta.':r.rows.length+' lote(s) de entrada. Confira o saldo físico antes de agir.')}
$('lot-load').onclick=safe(loadPurchaseLots);$('lot-status').onchange=safe(loadPurchaseLots);$('lot-trace-panel').ontoggle=()=>{if($('lot-trace-panel').open)safe(loadPurchaseLots)()};$('lot-search').onkeydown=e=>{if(e.key==='Enter')safe(loadPurchaseLots)()};

for(const id of ['stock-from','stock-to','stock-kind','stock-scope'])$(id).onchange=()=>{$('stock-csv').disabled=true;stockHistorySeq++;if(id==='stock-kind'||id==='stock-scope')safe(loadStockHistory)()};
$('stock-csv').onclick=()=>{if(!stockRows||stockRows.truncated||$('stock-csv').disabled)return;const r=stockRows,rows=[['HISTÓRICO DE ESTOQUE - GERENCIAL',r.start,r.end],['Data Brasília','Código','Produto','Tipo','Unidade','Movimento (milésimos)','Saldo antes (milésimos)','Contado (milésimos)','Motivo','Operador','PDV','Referência'],...r.rows.map(x=>[displayDate(x.at),x.sku,x.name,stockType[x.source]||x.source,unitOf(x),x.delta,x.expected,x.counted,x.reason,x.operator,x.terminal,x.source_id])];const blob=new Blob(['\uFEFF'+rows.map(x=>x.map(csvCell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});const link=document.createElement('a'),url=URL.createObjectURL(blob);link.href=url;link.download='anna-estoque-'+r.start+'-'+r.end+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
async function loadPurchaseHistory(){const q=new URLSearchParams({start:$('purchase-from').value,end:$('purchase-to').value});const rows=await api('purchases?'+q);let box=$('purchase-history-list');box.replaceChildren();if(!rows.length)box.append(el('p','Nenhuma entrada no período.'));for(const x of rows){let r=el('div',undefined,'item'),intro=el('div');intro.append(el('strong',x.supplier),el('small',displayDate(x.received_at)+' · '+(x.doc?'NF/ref. '+x.doc:'Sem nota informada')));r.append(intro,el('strong',money(x.total),'amount'));box.append(r)}}
$('purchase-history').onclick=safe(loadPurchaseHistory);
function opt(select,values){let prev=select.value;select.replaceChildren(new Option('Todos',''),...values.map(x=>new Option(x,x)));if(values.includes(prev))select.value=prev}
function metric(label,value){let n=el('div',undefined,'metric');n.append(el('span',label),el('strong',value));return n}
function itemLine(name,secondary,value){let r=el('div',undefined,'item'),meta=el('div');meta.append(el('strong',name),el('small',secondary));r.append(meta,el('strong',value,'amount'));return r}
async function loadReport(){const q=new URLSearchParams({start:$('report-from').value,end:$('report-to').value,terminal:$('report-terminal').value,operator:$('report-operator').value});let r=await api('report?'+q);lastReport=r;opt($('report-terminal'),r.terminals);opt($('report-operator'),r.operators);$('report-summary').replaceChildren(metric('Vendas',r.sales),metric('Faturamento',money(r.gross)),metric('Custo histórico',money(r.cost)),metric('Margem bruta em R$',money(r.grossMargin)),metric('Devoluções',money(r.refunded||0)),metric('Vendas líquidas',money(r.net??r.gross)),metric('Recebimentos de fiado',money(r.creditReceived||0)),metric('Reembolsos de fiado recebido',money(r.creditRefunded||0)),metric('Estornos de saldo anterior',money(r.openingCreditReversed||0)),metric('Margem líquida de devoluções',money(r.netMargin??r.grossMargin)),...Object.entries(r.methods).map(([k,v])=>metric(labels[k],money(v))));$('report-groups').replaceChildren(...(r.groups.length?r.groups.map(x=>itemLine(x.terminal,x.operator+' · '+x.sales+' venda(s)',money(x.gross))):[el('p','Sem vendas.')]));$('report-return-groups').replaceChildren(...(r.returnGroups?.length?r.returnGroups.map(x=>itemLine(x.terminal,x.operator+' · '+x.returns+' devolução(ões)',money(x.refunded))):[el('p','Sem devoluções.')]));$('report-products').replaceChildren(...(r.products.length?r.products.map(x=>itemLine(x.name,x.sku+' · Quantidade '+withUnit(x.qty,x),money(x.gross))):[el('p','Sem produtos vendidos.')]));$('report-negatives').replaceChildren(...(r.negativeStock.length?r.negativeStock.map(x=>itemLine(x.name,x.sku,'Saldo '+withUnit(x.stock,x))):[el('p','Nenhum saldo negativo.')]));$('report-csv').disabled=false}
$('report-run').onclick=safe(loadReport);for(const id of ['report-from','report-to'])$(id).onchange=()=>{$('report-terminal').value='';$('report-operator').value='';$('report-csv').disabled=true};
function csvCell(v){let s=String(v??'');if(/^[\s]*[=+@-]/.test(s)&&typeof v!=='number')s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
$('report-csv').onclick=()=>{if(!lastReport)return;const r=lastReport;const rows=[['RELATÓRIO GERENCIAL - NÃO FISCAL',r.start,r.end],['Vendas','Total (centavos)','Custo (centavos)','Margem (centavos)'],[r.sales,r.gross,r.cost,r.grossMargin],[],['Devoluções','Valor devolvido (centavos)','Vendas líquidas (centavos)','Custo revertido (centavos)','Margem líquida (centavos)'],[r.returns||0,r.refunded||0,r.net??r.gross,r.returnedCost||0,r.netMargin??r.grossMargin],['Recebimentos de fiado (centavos)',r.creditReceived||0],['Reembolsos de fiado recebido (centavos)',r.creditRefunded||0],['Estornos de saldo anterior (centavos)',r.openingCreditReversed||0],...Object.entries(r.openingReversalMethods||{}).map(([k,v])=>['Estorno saldo anterior - '+labels[k],v]),[],['PDV','Operador','Vendas','Total (centavos)'],...r.groups.map(g=>[g.terminal,g.operator,g.sales,g.gross]),[],['SKU','Produto','Unidade','Quantidade (milésimos)','Total (centavos)','Custo (centavos)'],...r.products.map(p=>[p.sku,p.name,unitOf(p),p.qty,p.gross,p.cost])];const blob=new Blob(['\uFEFF'+rows.map(x=>x.map(csvCell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});const link=document.createElement('a');const url=URL.createObjectURL(blob);link.href=url;link.download='anna-relatorio-'+r.start+'-'+r.end+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
drawPurchases();
if(PREVIEW){document.body.classList.add('preview-mode');text($('edition'),'Prévia online · v0.2.26');text($('notice'),'DEMONSTRAÇÃO INTERATIVA · dados fictícios somente nesta aba · não é venda, cobrança ou emissão real.');$('preview-reset').hidden=false;$('preview-reset').onclick=safe(async()=>{if(busy||!confirm('Reiniciar exclusivamente os dados fictícios desta demonstração?'))return;(await previewModule).reset();location.reload()});}
$('retry').onclick=safe(async()=>{if(!pending)return;const name=pending.name;const r=await cmd(name,pending.data);if(name==='sale'){cart.clear();quoteLink=null;lastId=null;if(r?.items){$('receipt-details').replaceChildren(el('p','Venda: '+r.id.slice(0,8).toUpperCase()),...r.items.map(x=>el('p',withUnit(x.qty,x)+' × '+x.name+' · '+money(x.total))),el('strong','Total: '+money(r.total)+' | Troco: '+money(r.change)),...Object.entries(r.payments).map(([m,v])=>el('p',labels[m]+': '+money(v))),...(r.credit?[el('p','Fiado: '+money(r.credit)+' · Vencimento '+quoteDate(r.dueOn))]:[]),el('p','Registro manual — não comprova liquidação eletrônica.'));text($('last-sale-title'),'Última venda · '+money(r.total)+' (recuperada)');$('last-sale').hidden=false;}}if(name==='purchase'){purchaseCart.clear();drawPurchases();await loadPurchaseHistory()}if(name==='credit-receipt'){await refresh();await loadCreditList();if(r?.customer)await selectCredit(r.customer)}if(name==='customer'){await loadCreditList();if(r?.id)await selectCredit(r.id)}if(name==='quote'){quoteCart.clear();drawQuoteCart();await loadQuoteHistory();if(r?.id)await selectQuote(r.id)}if(name==='quote-cancel'){await loadQuoteHistory();if(r?.id)await selectQuote(r.id)}if(name==='return'){await refresh();await loadReturnList();if(r?.sale)await selectReturn(r.sale)}if(name==='stock-count'){await loadStock();if(r?.product)await selectStock(r.product)}await refresh();await loadCatalog();feedback('Operação anterior recuperada e conferida. '+(r.id?'Código: '+r.id.slice(0,8):''))});
(async()=>{try{persistPending();await refresh();showWorkspace();await loadCatalog();if(PREVIEW&&state.role==='admin'&&!pending&&!sessionStorage.getItem('anna.gc.preview.cart.seeded')){const sample=await api('catalog');for(const sku of ['7890001','7890002']){let p=sample.find(x=>x.sku===sku);if(p){cart.set(p.id,{...p,qty:1000});lastId=p.id}}sessionStorage.setItem('anna.gc.preview.cart.seeded','1');drawCart()}feedback(pending?'Há uma operação aguardando confirmação. Use Recuperar operação anterior.':PREVIEW?'Prévia online pronta. Você já pode experimentar.':'Piloto local pronto.');$('search').focus()}catch(e){if(e.unauthorized||!state)showLogin(e.message);else feedback(e.message)}})();
