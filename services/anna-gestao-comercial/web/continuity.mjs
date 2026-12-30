// Local draft journal: no payments, customer data, credentials, or authorization secrets.
export const DRAFT_PREFIX='anna.gc.contingency.draft.v1.';
const MAX_DRAFTS=20,ID=/^[a-f0-9-]{36}$/i,scopeKeys=['instance','operator','terminal'];
const rule=(condition,message)=>{if(!condition)throw Error(message)};
export function sameScope(a,b){return !!a&&!!b&&scopeKeys.every(k=>typeof a[k]==='string'&&a[k]===b[k])}
export function makeDraft(state,items,previous=null){
 rule(state?.instance&&state?.operator&&state?.terminal,'Identificação do caixa indisponível.');
 rule(Array.isArray(items)&&items.length>0&&items.length<=99,'Informe itens do rascunho.');
 if(previous)rule(sameScope(state,previous),'Rascunho pertence a outro acesso.');
 const seen=new Set(),clean=items.map(p=>{
  rule(typeof p.id==='string'&&p.id.length<=64&&!seen.has(p.id)&&typeof p.sku==='string'&&p.sku.length<=64&&typeof p.name==='string'&&p.name.length<=200,'Produto do rascunho inválido.');seen.add(p.id);
  rule(Number.isSafeInteger(p.qty)&&p.qty>0&&p.qty<=1000000&&Number.isSafeInteger(p.price)&&p.price>=0&&p.price<=100000000&&Number.isSafeInteger(p.revision)&&p.revision>0,'Quantidade ou preço inválido.');
  return {id:p.id,sku:p.sku,name:p.name,qty:p.qty,price:p.price,revision:p.revision,unit:p.unit==='kg'?'kg':'un'};
 });
 const now=new Date().toISOString();return {version:1,id:previous?.id||crypto.randomUUID(),instance:state.instance,operator:state.operator,terminal:state.terminal,createdAt:previous?.createdAt||now,updatedAt:now,items:clean};
}
export function listDrafts(storage,state){
 let result=[];for(let i=0;i<storage.length;i++){const key=storage.key(i);if(!key?.startsWith(DRAFT_PREFIX))continue;
  try{const d=JSON.parse(storage.getItem(key));if(d?.version===1&&ID.test(d.id)&&key===DRAFT_PREFIX+d.id&&sameScope(state,d)){makeDraft(state,d.items,d);result.push(d)}}catch{}
 }return result.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
}
export function saveDraft(storage,state,items,previous=null){
 const d=makeDraft(state,items,previous);
 if(!previous)rule(listDrafts(storage,state).length<MAX_DRAFTS,'Limite de 20 rascunhos. Resolva os anteriores antes de criar outro.');
 storage.setItem(DRAFT_PREFIX+d.id,JSON.stringify(d));
 rule(storage.getItem(DRAFT_PREFIX+d.id)!==null,'Não foi possível salvar o rascunho.');
 return d;
}
export function removeDraft(storage,state,id){const d=listDrafts(storage,state).find(x=>x.id===id);if(d)storage.removeItem(DRAFT_PREFIX+id);return !!d}
export function clearPreviewDrafts(storage){const keys=[];for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k?.startsWith(DRAFT_PREFIX))keys.push(k)}for(const k of keys)storage.removeItem(k)}

const CACHE_KEY='anna.gc.contingency.catalog.v1',MAX_CATALOG_BYTES=3500000,MAX_AGE=24*60*60*1000;
export function validateCatalog(state,source,now=Date.now()){
 rule(source?.version===1&&sameScope(state,source)&&Array.isArray(source.products)&&source.products.length<=20000,'Catálogo de outro acesso ou estrutura inválida.');
 const at=Date.parse(source.at);rule(Number.isFinite(at)&&at<=now+60000&&now-at<=MAX_AGE,'Catálogo offline vencido ou relógio incompatível; atualize a cópia.');
 const ids=new Set(),skus=new Set();const products=source.products.map(p=>{
  rule(typeof p.id==='string'&&p.id.length<=64&&!ids.has(p.id)&&typeof p.sku==='string'&&p.sku.length>0&&p.sku.length<=64&&!skus.has(p.sku)&&typeof p.name==='string'&&p.name.length<=200,'Produto inválido na cópia.');ids.add(p.id);skus.add(p.sku);
  rule(Number.isSafeInteger(p.price)&&p.price>=0&&p.price<=100000000&&Number.isSafeInteger(p.revision)&&p.revision>0&&['kg','un'].includes(p.unit),'Preço, unidade ou revisão inválida.');
  return {id:p.id,sku:p.sku,name:p.name,price:p.price,revision:p.revision,unit:p.unit};
 });
 const w=source.weightLabel;rule(w&&typeof w.enabled==='boolean'&&typeof w.prefix==='string'&&/^2[0-9]$/.test(w.prefix)&&[4,5,6].includes(w.pluLength)&&[1,10,100].includes(w.gramsPerUnit),'Perfil de peso inválido.');
 return {version:1,instance:state.instance,operator:state.operator,terminal:state.terminal,at:source.at,products,weightLabel:{enabled:w.enabled,prefix:w.prefix,pluLength:w.pluLength,gramsPerUnit:w.gramsPerUnit}};
}
export function saveCatalog(storage,state,source){const item=validateCatalog(state,source),raw=JSON.stringify(item);rule(new TextEncoder().encode(raw).length<=MAX_CATALOG_BYTES,'Catálogo excede o limite local; nenhuma cópia parcial criada.');storage.setItem(CACHE_KEY,raw);return item}
export function loadCatalogCopy(storage,state){try{return validateCatalog(state,JSON.parse(storage.getItem(CACHE_KEY)))}catch{return null}}
export function clearCatalogCopy(storage){storage.removeItem(CACHE_KEY)}
export function searchCatalog(cache,term){if(!cache)throw Error('Nenhuma cópia do catálogo disponível. Atualize antes da próxima falha de rede.');rule(Date.now()-Date.parse(cache.at)<=MAX_AGE,'Cópia do catálogo offline venceu. Atualize a conexão.');const q=String(term||'').trim().toLowerCase().slice(0,100);return cache.products.filter(p=>p.sku.toLowerCase().includes(q)||p.name.toLowerCase().includes(q)).sort((a,b)=>Number(b.sku===term)-Number(a.sku===term)||a.name.localeCompare(b.name)).slice(0,60).map(p=>({...p,cached:true,lotTracked:false}));}

// The last verified scope is session-only; it grants no access to the server.
// It is intentionally minimized, and only enables draft-only tools in the same tab after reload.
const CONTEXT_KEY='anna.gc.local.offline-context.v1';
export function saveOfflineContext(session,state){
 if(!state?.instance||!state?.operator||!state?.terminal)return;
 const context={version:1,at:new Date().toISOString(),instance:state.instance,operator:state.operator,terminal:state.terminal,operatorName:state.operatorName||'',store:state.store||'',shift:state.current?.shift||null};
 session.setItem(CONTEXT_KEY,JSON.stringify(context));
}
export function loadOfflineContext(session){
 try{const x=JSON.parse(session.getItem(CONTEXT_KEY));if(x?.version!==1||!x.instance||!x.operator||!x.terminal||!x.shift||!Number.isFinite(Date.parse(x.at))||Date.now()-Date.parse(x.at)>MAX_AGE||Date.parse(x.at)>Date.now()+60000)return null;return {...x,role:'cashier',offlineContext:true,current:{shift:x.shift},entitlement:{mode:'offline_drafts',readOnly:true},lanMode:false}}catch{return null}
}
export function clearOfflineContext(session){session.removeItem(CONTEXT_KEY)}

// Evidence contains only the original operation identity. It is not proof of payment.
export function pendingEvidence(state,pending){
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,ident=/^[A-Za-z0-9_-]{1,64}$/;
 rule(state&&pending&&state.operator===pending.actor&&state.terminal===pending.terminal,'Comprovante pertence a outro acesso.');
 rule([pending.id,pending.instance,pending.name,pending.actor,pending.terminal].every(x=>typeof x==="string")&&uuid.test(pending.id)&&uuid.test(pending.instance)&&ident.test(pending.name)&&ident.test(pending.actor)&&ident.test(pending.terminal),'Identificação da operação inválida.');
 return {version:1,instance:pending.instance,id:pending.id,kind:pending.name,operator:pending.actor,terminal:pending.terminal};
}
