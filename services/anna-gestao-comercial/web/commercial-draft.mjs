// Draft-only handoff contract. Preview never posts a sale, payment or fiscal record.
const check=(x,m)=>{if(!x)throw Error(m)},money=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000000;
export const DEMO_SCOPE={organizationId:'anna-one-piloto',unitId:'loja-ficticia'};
export function sampleDraft(source){
 check(['anna-barber','anna-food','anna-auto'].includes(source),'Origem inválida.');
 const beauty=source==='anna-barber';
 return {schema:beauty?'anna.commercial.attendance-draft.v1':'anna.commercial.order-draft.v1',source,...DEMO_SCOPE,status:'draft_only',currency:'BRL',paymentStatus:'not_registered',fiscalStatus:'not_issued',idempotencyKey:source+':sample-'+crypto.randomUUID(),items:[beauty?{title:'Serviço fictício',quantity:1,unitPriceCents:2500}:{title:source==='anna-food'?'Pedido fictício':'Peça fictícia',quantityMillis:2000,unitPriceCents:1250}],totalCents:2500};
}
export function inspectDraft(d,scope=DEMO_SCOPE){
 check(d&&typeof d==='object'&&Object.keys(scope).every(k=>d[k]===scope[k]),'Rascunho fora da organização ou loja.');
 const beauty=d.source==='anna-barber';
 check((beauty&&d.schema==='anna.commercial.attendance-draft.v1'||['anna-food','anna-auto'].includes(d.source)&&d.schema==='anna.commercial.order-draft.v1')&&d.status==='draft_only'&&d.currency==='BRL'&&d.paymentStatus==='not_registered'&&d.fiscalStatus==='not_issued','Rascunho incompatível ou já registrado.');
 check(typeof d.idempotencyKey==='string'&&d.idempotencyKey.startsWith(d.source+':')&&d.idempotencyKey.length<=150,'Chave de origem inválida.');
 check(Array.isArray(d.items)&&d.items.length>=1&&d.items.length<=99,'Itens inválidos.');
 let total=0;for(const x of d.items){
  check(x&&typeof x.title==='string'&&x.title.trim()&&x.title.trim().length<=120&&money(x.unitPriceCents),'Item inválido.');
  const q=beauty?(x.quantity===1?1000:0):x.quantityMillis;
  check(Number.isSafeInteger(q)&&q>=1&&q<=1000000,'Quantidade inválida.');
  total+=Math.floor((x.unitPriceCents*q+500)/1000);check(money(total),'Total acima do limite.');
 }
 check(money(d.totalCents)&&total===d.totalCents,'Total divergente.');
 return {source:d.source,itemCount:d.items.length,totalCents:total,status:'preview_only',paymentStatus:'not_registered',fiscalStatus:'not_issued',canPost:false};
}

/** Read-only Food handoff: scope must originate from an authorized catalogue, never the uploaded bundle. */
export function inspectFoodBatch(drafts,scope){
 check(scope&&typeof scope.organizationId==='string'&&typeof scope.unitId==='string'&&scope.organizationId.length>0&&scope.unitId.length>0,'Selecione uma origem confirmada.');
 check(Array.isArray(drafts)&&drafts.length>=1&&drafts.length<=100,'Quantidade de pedidos inválida.');
 const seen=new Set(),orders=[];let total=0,itemCount=0;
 for(const d of drafts){
  check(d?.source==='anna-food','Origem não é AnnA Food.');
  const r=inspectDraft(d,scope);check(/^anna-food:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.idempotencyKey)&&!seen.has(d.idempotencyKey.toLowerCase()),'Pedido duplicado ou identificador inválido.');
  seen.add(d.idempotencyKey.toLowerCase());total+=r.totalCents;itemCount+=r.itemCount;check(money(total),'Total acima do limite.');
  orders.push({idempotencyKey:d.idempotencyKey,totalCents:r.totalCents,itemCount:r.itemCount,items:d.items.map(x=>({title:x.title,quantityMillis:x.quantityMillis,unitPriceCents:x.unitPriceCents}))});
 }
 return {source:'anna-food',orderCount:orders.length,itemCount,totalCents:total,orders,status:'preview_only',paymentStatus:'not_registered',fiscalStatus:'not_issued',canPost:false};
}

const FOOD_PILOT='2a17b944-5d32-426a-b73d-8ae2a870db86',id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(v),uuid4=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v),exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys;
export function foodPreviewTarget(scope,instance){
 check(id(scope.organizationId)&&id(scope.unitId)&&uuid4(instance),'Identificação do PDV inválida.');
 return {schema:'anna.food.preview-target.v1',organizationId:scope.organizationId,unitId:scope.unitId,instance,mode:'demonstration'};
}
function checkTarget(t){check(exact(t,'instance,mode,organizationId,schema,unitId')&&t.schema==='anna.food.preview-target.v1'&&t.mode==='demonstration','Identificação de demonstração inválida.');return foodPreviewTarget(t,t.instance)}
function splitCheck(split,total){check(split===null||Array.isArray(split)&&split.length>=1&&split.length<=20&&split.every(x=>Number.isSafeInteger(x)&&x>0&&x<=total)&&split.reduce((a,b)=>a+b,0)===total,'Divisão divergente.');}
export function makeFoodPreviewEnvelope(drafts,scope,target,split=null){
 check(exact(scope,'organizationId,unitId')&&scope.organizationId===FOOD_PILOT&&uuid4(scope.unitId),'Origem fictícia AnnA One inválida.');
 const confirmed=checkTarget(target),r=inspectFoodBatch(drafts,scope);check(drafts.every(d=>uuid4(d.idempotencyKey.slice(10))),'Identificador de pedido inválido.');splitCheck(split,r.totalCents);
 return {schema:'anna.food.pdv-preview.v1',target:confirmed,source:scope,drafts,split,status:'preview_only'};
}
export function inspectFoodEnvelope(e,expectedTarget){
 check(exact(e,'drafts,schema,source,split,status,target')&&e.schema==='anna.food.pdv-preview.v1'&&e.status==='preview_only','Arquivo de prévia inválido.');
 const a=checkTarget(e.target),b=checkTarget(expectedTarget);check(Object.keys(b).every(k=>a[k]===b[k]),'Arquivo destinado a outro PDV.');
 const v=makeFoodPreviewEnvelope(e.drafts,e.source,a,e.split),r=inspectFoodBatch(v.drafts,v.source);
 return {source:'anna-food',orderCount:r.orderCount,itemCount:r.itemCount,totalCents:r.totalCents,split:e.split,status:'preview_only',paymentStatus:'not_registered',fiscalStatus:'not_issued',canPost:false};
}
