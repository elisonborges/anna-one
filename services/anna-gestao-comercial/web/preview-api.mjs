// Simulated browser-only demonstration API, deliberately unrelated to the SQLite service.
// Never sends requests, handles real data, authorizes users, executes payments, or syncs.
const KEY='anna.gc.preview.state.v1';
const METHODS=['dinheiro','pix_manual','debito_manual','credito_manual'];
const uid=()=>crypto.randomUUID(),ts=()=>new Date().toISOString(),copy=x=>JSON.parse(JSON.stringify(x));
const err=m=>{throw Error(m)},check=(v,m)=>{if(!v)err(m)};
const int=(v,min=0,max=100000000)=>{check(Number.isSafeInteger(v)&&v>=min&&v<=max,'Valor inválido nesta simulação.');return v};
const txt=(v,name,max=120)=>{check(typeof v==='string'&&v.trim()&&v.trim().length<=max,name+' inválido.');return v.trim()};
const calc=(p,q)=>Math.floor((p*q+500)/1000);
const localDay=value=>{let d=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));let f=k=>d.find(x=>x.type===k).value;return f('year')+'-'+f('month')+'-'+f('day')};
function fresh(){const items=[['7890001','Arroz 1 kg',450,699,10000],['7890002','Feijão 1 kg',530,899,5000],['7890003','Água 500 ml',100,250,0],['7890004','Café 250 g',900,1390,8000],['7890005','Açúcar 1 kg',300,459,12000]];
 return {version:1,instance:uid(),products:items.map(([sku,name,cost,price,stock])=>({id:uid(),sku,name,cost,price,stock,revision:1})),shifts:[{id:uid(),opening:10000,openedAt:ts(),closedAt:null,counted:null,supplies:0,withdrawals:0}],sales:[],purchases:[],customers:[],commands:{}};
}
function read(){try{let s=JSON.parse(sessionStorage.getItem(KEY));if(s?.version===1&&Array.isArray(s.products)&&Array.isArray(s.shifts)&&s.commands)return s;}catch{}let d=fresh();save(d);return d}
function save(d){sessionStorage.setItem(KEY,JSON.stringify(d))}
export function reset(){sessionStorage.removeItem(KEY);sessionStorage.removeItem('anna.gc.preview.cart.seeded');sessionStorage.removeItem('anna.gc.preview.pending');save(fresh())}
function current(s){return s.shifts.find(x=>!x.closedAt)}
function getShift(s,body){let r=current(s);check(r&&r.id===body.shift,'Abra o caixa da demonstração.');return r}
function reportShift(s,shift){if(!shift)return null;let sales=s.sales.filter(x=>x.shift===shift.id);let methods=Object.fromEntries(METHODS.map(k=>[k,0]));for(const sale of sales)for(const [k,v] of Object.entries(sale.payments))methods[k]+=v;let expected=shift.opening+methods.dinheiro+shift.supplies-shift.withdrawals;return {shift:shift.id,operator:'operador-demo',terminal:'PDV-DEMO',opening:shift.opening,openedAt:shift.openedAt,closedAt:shift.closedAt,methods,gross:sales.reduce((a,x)=>a+x.total,0),sales:sales.length,supplies:shift.supplies,withdrawals:shift.withdrawals,expected,counted:shift.counted,difference:shift.counted===null?null:shift.counted-expected}}
function product(s,id){let p=s.products.find(x=>x.id===id);check(p,'Produto não encontrado na demonstração.');return p}
function lines(s,items,kind){check(Array.isArray(items)&&items.length>=1&&items.length<=99,'Informe itens.');check(new Set(items.map(i=>i.id)).size===items.length,'Agrupe itens iguais.');return items.map(i=>{let p=product(s,i.id);check(i.revision===p.revision,'Produto alterado; consulte novamente.');let q=int(i.qty,1,1000000),unit=kind==='sale'?p.price:int(i.unitCost);return {p,q,unit,total:calc(unit,q)}})}
function period(q){let a=q.get('start'),b=q.get('end');check(/^\d{4}-\d{2}-\d{2}$/.test(a||'')&&/^\d{4}-\d{2}-\d{2}$/.test(b||'')&&a<=b&&(Date.parse(b)-Date.parse(a))/86400000<=30,'Informe período de até 31 dias.');return [a,b]}
function report(s,q){let [start,end]=period(q);let terminal=q.get('terminal')||'',operator=q.get('operator')||'';let all=s.sales.filter(x=>{let d=localDay(x.at);return d>=start&&d<=end});let selected=all.filter(x=>(!terminal||terminal==='PDV-DEMO')&&(!operator||operator==='operador-demo'));let methods=Object.fromEntries(METHODS.map(k=>[k,0])),by=new Map(),cost=0,gross=0;for(const sale of selected){gross+=sale.total;for(const [k,v] of Object.entries(sale.payments))methods[k]+=v;for(const i of sale.items){let c=calc(i.cost,i.qty);cost+=c;let p=by.get(i.id)||{product:i.id,sku:i.sku,name:i.name,qty:0,gross:0,cost:0};p.qty+=i.qty;p.gross+=i.total;p.cost+=c;by.set(i.id,p)}}return {start,end,sales:selected.length,gross,cost,grossMargin:gross-cost,methods,groups:selected.length?[{terminal:'PDV-DEMO',operator:'operador-demo',sales:selected.length,gross}]:[],products:[...by.values()].sort((a,b)=>b.qty-a.qty).slice(0,100),terminals:all.length?['PDV-DEMO']:[],operators:all.length?['operador-demo']:[],negativeStock:s.products.filter(x=>x.stock<0).map(({sku,name,stock})=>({sku,name,stock}))}}
function mutate(s,route,rid,d){
 switch(route){
  case 'brand': {let name=txt(d.name,'Nome da loja',80);check(d.logo===null||(typeof d.logo==='string'&&d.logo.startsWith('data:image/png;base64,')&&d.logo.length<=60000),'Logomarca inválida.');s.brand={name,logo:d.logo};return {name,hasLogo:!!d.logo}}
  case 'open': {check(!current(s),'Caixa já aberto.');let shift={id:rid,opening:int(d.opening),openedAt:ts(),closedAt:null,counted:null,supplies:0,withdrawals:0};s.shifts.push(shift);return reportShift(s,shift)}
  case 'cash': {let sh=getShift(s,d),delta=int(d.delta,-100000000,100000000);check(delta!==0,'Informe o valor.');txt(d.reason,'Motivo');check(reportShift(s,sh).expected+delta>=0,'Sangria acima do dinheiro esperado.');if(delta>0)sh.supplies+=delta;else sh.withdrawals-=delta;return reportShift(s,sh)}
  case 'close': {let sh=getShift(s,d);sh.counted=int(d.counted);sh.closedAt=ts();return reportShift(s,sh)}
  case 'product':{let sku=txt(d.sku,'Código',64),name=txt(d.name,'Produto'),cost=int(d.cost),price=int(d.price);check(!s.products.some(p=>p.sku===sku&&p.id!==d.id),'Código já cadastrado.');let p;if(d.id){p=product(s,d.id);check(p.revision===d.revision,'Produto alterado; consulte novamente.');Object.assign(p,{sku,name,cost,price,revision:p.revision+1})}else{p={id:uid(),sku,name,cost,price,revision:1,stock:0};s.products.push(p)}return copy(p)}
  case 'adjust':{let p=product(s,d.id),delta=int(d.delta,-1000000,1000000);check(delta!==0,'Informe movimento.');txt(d.reason,'Motivo');p.stock+=delta;return {id:p.id,delta,stock:p.stock}}
  case 'customer':{let p={id:uid(),name:txt(d.name,'Cliente fictício')};s.customers.push(p);return p}
  case 'sale':{let sh=getShift(s,d),xs=lines(s,d.items,'sale'),total=xs.reduce((a,x)=>a+x.total,0);check(total>0,'Informe venda válida.');let payments={};check(Array.isArray(d.payments)&&d.payments.length>0,'Informe pagamento.');for(const x of d.payments){check(METHODS.includes(x.method)&&!payments[x.method],'Forma inválida.');payments[x.method]=int(x.amount,1)}check(Object.values(payments).reduce((a,b)=>a+b,0)===total,'Recebimentos divergem do total.');let received=int(d.cashReceived);check(received>=(payments.dinheiro||0)&&(payments.dinheiro||received===0),'Troco apenas em dinheiro.');let warnings=[],items=[];for(const x of xs){x.p.stock-=x.q;if(x.p.stock<0)warnings.push({product:x.p.name,stock:x.p.stock});items.push({id:x.p.id,name:x.p.name,sku:x.p.sku,qty:x.q,price:x.unit,total:x.total,cost:x.p.cost})}let r={id:rid,shift:sh.id,at:ts(),total,payments,change:received-(payments.dinheiro||0),warnings,items,fiscalStatus:'not_issued',paymentStatus:'manual_record_only'};s.sales.push(r);return r}
  case 'purchase':{let supplier=txt(d.supplier,'Fornecedor'),doc=typeof d.document==='string'?d.document.trim():'';check(doc.length<=100,'Referência inválida.');if(doc)check(!s.purchases.some(x=>x.supplier.toLowerCase()===supplier.toLowerCase()&&x.document?.toLowerCase()===doc.toLowerCase()),'Documento já recebido.');let xs=lines(s,d.items,'purchase'),items=[];for(let n=0;n<xs.length;n++){let x=xs[n];x.p.stock+=x.q;if(d.items[n].updateCost&&x.p.cost!==x.unit){x.p.cost=x.unit;x.p.revision++}items.push({id:x.p.id,name:x.p.name,qty:x.q,unitCost:x.unit,total:x.total,stock:x.p.stock,revision:x.p.revision})}let r={id:rid,supplier,document:doc||null,total:items.reduce((a,x)=>a+x.total,0),items,fiscalStatus:'reference_only',at:ts()};s.purchases.push(r);return r}
  default:err('Recurso ainda indisponível nesta prévia.');
 }
}
export async function request(path,body){
 const url=new URL(path,'https://preview.invalid/'),route=url.pathname.slice(1),q=url.searchParams,s=read();
 if(!body){
   if(route==='state')return {version:'0.2.3',instance:s.instance,store:s.brand?.name||'Loja demonstração',storeLogo:s.brand?.logo||null,terminal:'PDV-DEMO',operator:'operador-demo',pilot:true,preview:true,current:reportShift(s,current(s)),last:reportShift(s,[...s.shifts].reverse().find(x=>x.closedAt))};
   if(route==='catalog'){let term=(q.get('q')||'').trim().toLowerCase();return s.products.filter(p=>p.name.toLowerCase().includes(term)||p.sku.toLowerCase().includes(term)).sort((a,b)=>Number(b.sku===term)-Number(a.sku===term)||a.name.localeCompare(b.name)).slice(0,60)}
   if(route==='report')return report(s,q);
   if(route==='purchases'){let [a,b]=period(q);return s.purchases.filter(x=>{let d=localDay(x.at);return d>=a&&d<=b}).slice(-200).reverse().map(x=>({id:x.id,supplier:x.supplier,doc:x.document,received_at:x.at,total:x.total,operator:'operador-demo'}))}
   err('Tela ainda não disponível nesta prévia.')
 }
 check(typeof body.id==='string'&&body.data&&typeof body.data==='object','Operação inválida.');
 let prior=s.commands[body.id],key=JSON.stringify([route,body.data]);if(prior){check(prior.key===key,'Código já utilizado.');return copy(prior.result)}
 // Mutate a fresh snapshot, persist only the completed demonstration operation.
 let result=mutate(s,route,body.id,body.data);s.commands[body.id]={key,result};save(s);return copy(result)
}
