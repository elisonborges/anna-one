// Side-effect-free Food rules shared by the preview and future server. Never post a sale.
import {cents,isIdentifier,clockMinutes} from './appointment-quote.mjs';
import {preparationFields} from '../food-kitchen.mjs';
const invalid=m=>{throw new RangeError(m)};
const str=(s,max=100)=>typeof s==='string'&&s.trim()&&s.trim().length<=max?s.trim():invalid('Texto inválido');
const int=(x,a,b,m='Quantidade inválida')=>Number.isSafeInteger(x)&&x>=a&&x<=b?x:invalid(m);
const list=(a,max=99)=>Array.isArray(a)&&a.length<=max?a:invalid('Lista inválida');
const id=x=>isIdentifier(x)?x:invalid('Identificador inválido');
const distinct=(a)=>{if(new Set(a.map(x=>x.id)).size!==a.length)invalid('Identificador repetido');return a};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x)}return x};
const optionalText=(x,max)=>x==null||x===''?'':str(x,max);
const picture=x=>{if(x==null||x==='')return '';if(typeof x!=='string'||x.length>32768||!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(x)||x.slice(23).length%4!==0)invalid('Imagem JPEG inválida ou muito grande.');return x};
const isoDate=x=>{if(typeof x!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(x))invalid('Data inválida.');const d=new Date(x+'T12:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==x)invalid('Data inválida.');return x};
const interval=x=>{if(!x||typeof x.enabled!=='boolean')invalid('Horário inválido.');const open=clockMinutes(x.open),close=clockMinutes(x.close);if(open>=close)invalid('Horário inválido.');return {enabled:x.enabled,open:x.open,close:x.close}};
const schedule=x=>{if(x==null)return undefined;if(!x||!Array.isArray(x.week)||x.week.length!==7)invalid('Configure os sete dias da semana.');const week=x.week.map(interval);const exceptions=list(x.exceptions??[],60).map(e=>({date:isoDate(e.date),...interval(e)}));if(new Set(exceptions.map(e=>e.date)).size!==exceptions.length)invalid('Data especial repetida.');return {week,exceptions}};
export function foodHours(menu,date){if(!menu.schedule)return {enabled:true,open:menu.open,close:menu.close};const day=isoDate(date);return menu.schedule.exceptions.find(e=>e.date===day)??menu.schedule.week[new Date(day+'T12:00:00Z').getUTCDay()];}
export function validateMenu(input){
 const revision=int(input.revision,1,Number.MAX_SAFE_INTEGER,'Revisão inválida'),name=str(input.name,80);
 const color=x=>typeof x==='string'&&/^#[0-9a-f]{6}$/i.test(x)?x:invalid('Cor inválida');
 const open=clockMinutes(input.open),close=clockMinutes(input.close);if(open>=close)invalid('Horário inválido');
 const categories=distinct(list(input.categories,30).map(x=>({id:id(x.id),title:str(x.title,60)})));
 const items=distinct(list(input.items,150).map(x=>{
  if(!categories.some(c=>c.id===x.category))invalid('Categoria inválida');
  const variants=distinct(list(x.variants,12).map(v=>({id:id(v.id),title:str(v.title,60),priceCents:cents(v.priceCents)})));if(!variants.length)invalid('Cadastre um tamanho ou opção');
  const groups=distinct(list(x.groups??[],12).map(g=>{const options=distinct(list(g.options,30).map(o=>({id:id(o.id),title:str(o.title,60),extraCents:cents(o.extraCents)})));const min=int(g.min,0,options.length),max=int(g.max,min,options.length);return {id:id(g.id),title:str(g.title,60),min,max,options}}));
  return {id:id(x.id),category:x.category,...preparationFields(x),title:str(x.title,80),...(x.photo?{photo:picture(x.photo)}:{}),description:typeof x.description==='string'&&x.description.length<=160?x.description:invalid('Descrição inválida'),available:x.available===true,quantity:int(x.quantity,0,9999),variants,groups};
 }));
 const logo=picture(input.logo),instagram=optionalText(input.instagram,30),phone=optionalText(input.phone,16),hours=schedule(input.schedule);if(instagram&&!/^[A-Za-z0-9._]{1,30}$/.test(instagram))invalid('Informe somente o usuário do Instagram.');if(phone&&!/^\+?[0-9]{10,15}$/.test(phone))invalid('Telefone inválido. Use DDD e número, somente dígitos.');const fulfillment=input.fulfillment==null?undefined:(()=>{const f=input.fulfillment;if(!f||typeof f.pickup!=='boolean'||typeof f.delivery!=='boolean'||!f.pickup&&!f.delivery)invalid('Selecione uma modalidade.');const regions=f.regions==null?[]:distinct(list(f.regions,30).map(r=>({id:id(r.id),name:str(r.name,60),feeCents:cents(r.feeCents),etaMinutes:int(r.etaMinutes,5,240,'Previsão de entrega inválida.')})));return {pickup:f.pickup,delivery:f.delivery,deliveryFeeCents:cents(f.deliveryFeeCents),...(f.scheduled===true?{scheduled:true}:{}),...(regions.length?{regions}:{})};})();return freeze({revision,name,...(logo?{logo}:{}),...(instagram?{instagram}:{}),...(phone?{phone}:{}),...(hours?{schedule:hours}:{}),...(fulfillment?{fulfillment}:{}),primary:color(input.primary),secondary:color(input.secondary),open:input.open,close:input.close,accepting:input.accepting===true,categories,items});
}
// Civil time is always supplied by the server (Fortaleza); no client clock authority.
export function foodOrderTime(menu,now,scheduledFor,channel){
 if(scheduledFor==null)return {date:now.date,time:now.time};
 if(!menu.fulfillment?.scheduled||!['pickup','delivery'].includes(channel)||!scheduledFor||typeof scheduledFor!=='object'||Array.isArray(scheduledFor)||Object.keys(scheduledFor).sort().join(',')!=='date,time')invalid('Agendamento indisponível.');
 const date=isoDate(scheduledFor.date),time=scheduledFor.time,minutes=clockMinutes(time);
 const today=isoDate(now.date),nowMinutes=clockMinutes(now.time);
 const delta=Math.round((Date.parse(date+'T12:00:00Z')-Date.parse(today+'T12:00:00Z'))/86400000);
 if(delta<0||delta>6||delta*1440+minutes-nowMinutes<30||minutes%15!==0)invalid('Escolha um horário a partir de 30 minutos de antecedência, nos próximos 7 dias, em intervalos de 15 minutos.');
 const hours=foodHours(menu,date);if(!hours.enabled||minutes<clockMinutes(hours.open)||minutes>=clockMinutes(hours.close))invalid('Horário agendado fora do atendimento.');
 return {date,time};
}
export function quoteFood(menu,request){
 const m=validateMenu(menu);if(m.revision!==request.revision)invalid('Cardápio mudou. Confira novamente.');
 if(!m.accepting)invalid('Pedidos pausados.');
 const now=clockMinutes(request.time),hours=foodHours(m,request.date);if(!hours.enabled||now<clockMinutes(hours.open)||now>=clockMinutes(hours.close))invalid('Fora do horário de atendimento.');
 if(!['pickup','delivery','table','counter'].includes(request.channel))invalid('Canal inválido.');
 if(m.fulfillment&&['pickup','delivery'].includes(request.channel)&&!m.fulfillment[request.channel])invalid('Modalidade indisponível.');const regions=m.fulfillment?.regions??[];let region;if(request.channel==='delivery'&&regions.length){region=regions.find(r=>r.id===request.regionId);if(!region)invalid('Selecione uma região de entrega disponível.');}else if(request.regionId!==undefined)invalid('Região incompatível com esta modalidade.');const shipping=request.channel==='delivery'?cents(region?.feeCents??m.fulfillment?.deliveryFeeCents??request.deliveryFeeCents):0;
 const lines=list(request.lines,40);if(!lines.length)invalid('Seu pedido está vazio.');
 const quantities=new Map();const items=lines.map(line=>{
  const item=m.items.find(x=>x.id===line.itemId);if(!item||!item.available)invalid('Item indisponível.');
  const quantity=int(line.quantity,1,99);const q=(quantities.get(item.id)||0)+quantity;quantities.set(item.id,q);if(q>item.quantity)invalid('Quantidade disponível excedida.');
  const variant=item.variants.find(x=>x.id===line.variantId);if(!variant)invalid('Opção indisponível.');
  const chosen=line.choices??{};if(typeof chosen!=='object'||Array.isArray(chosen)||Object.keys(chosen).some(k=>!item.groups.some(g=>g.id===k)))invalid('Adicional inválido.');
  const extras=item.groups.flatMap(group=>{const selected=list(chosen[group.id]??[],group.max);if(new Set(selected).size!==selected.length||selected.length<group.min||selected.length>group.max)invalid('Confira '+group.title+'.');return selected.map(k=>{const o=group.options.find(x=>x.id===k);if(!o)invalid('Adicional indisponível.');return {group:group.title,id:o.id,title:o.title,extraCents:o.extraCents}})});
  const unitPriceCents=cents(variant.priceCents+extras.reduce((a,b)=>a+b.extraCents,0));return {itemId:item.id,...preparationFields(item),title:item.title,variant:variant.title,extras,quantity,unitPriceCents,lineCents:cents(unitPriceCents*quantity),note:typeof line.note==='string'&&line.note.length<=160?line.note:invalid('Observação inválida')};
 });
 const subtotalCents=cents(items.reduce((n,x)=>n+x.lineCents,0));return freeze({revision:m.revision,channel:request.channel,...(region?{deliveryRegion:region}:{}),items,subtotalCents,deliveryFeeCents:shipping,totalCents:cents(subtotalCents+shipping)});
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
