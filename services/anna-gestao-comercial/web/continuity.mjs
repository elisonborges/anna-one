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
