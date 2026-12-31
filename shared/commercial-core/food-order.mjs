// Side-effect-free Food rules shared by the preview and future server. Never post a sale.
import {cents,isIdentifier,clockMinutes} from './appointment-quote.mjs';
const invalid=m=>{throw new RangeError(m)};
const str=(s,max=100)=>typeof s==='string'&&s.trim()&&s.trim().length<=max?s.trim():invalid('Texto inválido');
const int=(x,a,b,m='Quantidade inválida')=>Number.isSafeInteger(x)&&x>=a&&x<=b?x:invalid(m);
const list=(a,max=99)=>Array.isArray(a)&&a.length<=max?a:invalid('Lista inválida');
const id=x=>isIdentifier(x)?x:invalid('Identificador inválido');
const distinct=(a)=>{if(new Set(a.map(x=>x.id)).size!==a.length)invalid('Identificador repetido');return a};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x)}return x};
export function validateMenu(input){
 const revision=int(input.revision,1,Number.MAX_SAFE_INTEGER,'Revisão inválida'),name=str(input.name,80);
 const color=x=>typeof x==='string'&&/^#[0-9a-f]{6}$/i.test(x)?x:invalid('Cor inválida');
 const open=clockMinutes(input.open),close=clockMinutes(input.close);if(open>=close)invalid('Horário inválido');
 const categories=distinct(list(input.categories,30).map(x=>({id:id(x.id),title:str(x.title,60)})));
 const items=distinct(list(input.items,150).map(x=>{
  if(!categories.some(c=>c.id===x.category))invalid('Categoria inválida');
  const variants=distinct(list(x.variants,12).map(v=>({id:id(v.id),title:str(v.title,60),priceCents:cents(v.priceCents)})));if(!variants.length)invalid('Cadastre um tamanho ou opção');
  const groups=distinct(list(x.groups??[],12).map(g=>{const options=distinct(list(g.options,30).map(o=>({id:id(o.id),title:str(o.title,60),extraCents:cents(o.extraCents)})));const min=int(g.min,0,options.length),max=int(g.max,min,options.length);return {id:id(g.id),title:str(g.title,60),min,max,options}}));
  return {id:id(x.id),category:x.category,title:str(x.title,80),description:typeof x.description==='string'&&x.description.length<=160?x.description:invalid('Descrição inválida'),available:x.available===true,quantity:int(x.quantity,0,9999),variants,groups};
 }));
 return freeze({revision,name,primary:color(input.primary),secondary:color(input.secondary),open:input.open,close:input.close,accepting:input.accepting===true,categories,items});
}
export function quoteFood(menu,request){
 const m=validateMenu(menu);if(m.revision!==request.revision)invalid('Cardápio mudou. Confira novamente.');
 if(!m.accepting)invalid('Pedidos pausados.');
 const now=clockMinutes(request.time);if(now<clockMinutes(m.open)||now>=clockMinutes(m.close))invalid('Fora do horário de atendimento.');
 if(!['pickup','delivery','table','counter'].includes(request.channel))invalid('Canal inválido.');
 const shipping=request.channel==='delivery'?cents(request.deliveryFeeCents):0;
 const lines=list(request.lines,40);if(!lines.length)invalid('Seu pedido está vazio.');
 const quantities=new Map();const items=lines.map(line=>{
  const item=m.items.find(x=>x.id===line.itemId);if(!item||!item.available)invalid('Item indisponível.');
  const quantity=int(line.quantity,1,99);const q=(quantities.get(item.id)||0)+quantity;quantities.set(item.id,q);if(q>item.quantity)invalid('Quantidade disponível excedida.');
  const variant=item.variants.find(x=>x.id===line.variantId);if(!variant)invalid('Opção indisponível.');
  const chosen=line.choices??{};if(typeof chosen!=='object'||Array.isArray(chosen)||Object.keys(chosen).some(k=>!item.groups.some(g=>g.id===k)))invalid('Adicional inválido.');
  const extras=item.groups.flatMap(group=>{const selected=list(chosen[group.id]??[],group.max);if(new Set(selected).size!==selected.length||selected.length<group.min||selected.length>group.max)invalid('Confira '+group.title+'.');return selected.map(k=>{const o=group.options.find(x=>x.id===k);if(!o)invalid('Adicional indisponível.');return {group:group.title,id:o.id,title:o.title,extraCents:o.extraCents}})});
  const unitPriceCents=cents(variant.priceCents+extras.reduce((a,b)=>a+b.extraCents,0));return {itemId:item.id,title:item.title,variant:variant.title,extras,quantity,unitPriceCents,lineCents:cents(unitPriceCents*quantity),note:typeof line.note==='string'&&line.note.length<=160?line.note:invalid('Observação inválida')};
 });
 const subtotalCents=cents(items.reduce((n,x)=>n+x.lineCents,0));return freeze({revision:m.revision,channel:request.channel,items,subtotalCents,deliveryFeeCents:shipping,totalCents:cents(subtotalCents+shipping)});
}
export function makeFoodDraft(quote,{organizationId,unitId,requestId}){
 id(organizationId);id(unitId);id(requestId);
 const items=quote.items.map(x=>({title:x.title+' · '+x.variant+(x.extras.length?' · '+x.extras.map(v=>v.title).join(', '):''),quantityMillis:x.quantity*1000,unitPriceCents:x.unitPriceCents}));
 if(quote.deliveryFeeCents)items.push({title:'Taxa de entrega',quantityMillis:1000,unitPriceCents:quote.deliveryFeeCents});
 return freeze({schema:'anna.commercial.order-draft.v1',source:'anna-food',status:'draft_only',currency:'BRL',paymentStatus:'not_registered',fiscalStatus:'not_issued',organizationId,unitId,idempotencyKey:'anna-food:'+requestId,items,totalCents:quote.totalCents});
}
const flow={received:['confirmed','canceled'],confirmed:['preparing','canceled'],preparing:['ready','canceled'],ready:['delivered','dispatched','canceled'],dispatched:['delivered','canceled'],delivered:[],canceled:[]};
export function advanceFood(order,to){
 if(!flow[order.status]?.includes(to))invalid('Transição indisponível.');
 if(to==='dispatched'&&order.quote.channel!=='delivery'||to==='delivered'&&order.quote.channel==='delivery'&&order.status!=='dispatched')invalid('Confira a modalidade de atendimento.');
 if(to==='canceled'&&order.receivedCents>0)invalid('Concilie o pagamento antes de cancelar.');
 return freeze({...order,status:to,events:[...order.events,{status:to}],lossReview:to==='canceled'&&['preparing','ready','dispatched'].includes(order.status)});
}
export function receiveFood(order,amount){
 const n=cents(amount);if(n===0||order.status==='canceled'||order.receivedCents+n>order.quote.totalCents)invalid('Confira o valor informado.');
 return freeze({...order,receivedCents:order.receivedCents+n});
}
export const paymentState=order=>order.receivedCents===0?'pending':order.receivedCents===order.quote.totalCents?'paid':'partial';
export function createFoodLab(){
 const orders=new Map();
 return {submit(requestId,quote){id(requestId);const key=JSON.stringify(quote);if(orders.has(requestId)){const old=orders.get(requestId);if(old.key!==key)invalid('Tentativa repetida com conteúdo diferente.');return old.order;}
 const order=freeze({id:requestId,code:String(orders.size+1).padStart(3,'0'),status:'received',quote,receivedCents:0,events:[{status:'received'}],lossReview:false});orders.set(requestId,{key,order});return order;},get(id){return orders.get(id)?.order},update(id,fn){const x=orders.get(id);if(!x)invalid('Pedido não encontrado');const order=fn(x.order);orders.set(id,{...x,order});return order;},list(){return [...orders.values()].map(x=>x.order)}};
}
