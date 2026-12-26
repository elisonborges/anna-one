// Only pending commercial commands are remembered, in the active tab's memory.
// SHA-256 of canonical payload avoids retaining customer text in the retry map.
const ID='[0-9a-fA-F-]{36}';
const PATH=new RegExp('^/v1/(?:catalog/categories|catalog/items(?:/'+ID+'/update)?|price-lists|price-entries(?:/'+ID+'/close)?|crm/opportunities(?:/'+ID+'/(?:update|interactions))?|proposals(?:/'+ID+'/advance)?|contracts(?:/'+ID+'/(?:advance|amendments))?|contract-amendments/'+ID+'/decide|license-rights(?:/'+ID+'/revoke)?|license-allocations(?:/'+ID+'/release)?|commercial-offers(?:/'+ID+'/(?:contract|promotions|revoke))?|financial-obligations|financial-installments/'+ID+'/settlements|financial-settlements/'+ID+'/reverse|treasury/(?:accounts|transfers|links)|finance-recurring/(?:renegotiate|rules|generate|close)|cashflow/(?:reconcile|void)|purchase-requests(?:/'+ID+'/(?:advance|quotes|orders))?|purchase-orders/'+ID+'/(?:decide|receipts)|purchase-receipts/'+ID+'/(?:payable|review)|stock-products|warehouses|stock-movements/'+ID+'|stock-controls|assets(?:/'+ID+'/movements)?|asset-lifecycle/'+ID+'|documents(?:/'+ID+'/versions)?|tax/rules(?:/'+ID+'/review)?|tax/simulations|fiscal-preparations(?:/'+ID+'/(?:review|withdraw))?|fiscal-profiles|fiscal-obligations(?:/'+ID+'/close)?|fiscal-documents(?:/'+ID+'/cancel-record)?|management-dimensions(?:/'+ID+'/deactivate)?|management-allocations/'+ID+'|management-budgets|management-periods|ledger/(?:accounts|entries(?:/'+ID+'/reverse)?)|hr/(?:grants(?:/'+ID+'/revoke)?|positions|relationships(?:/'+ID+'/movements)?)|dp/(?:profiles|assignments(?:/'+ID+'/close)?|absences(?:/'+ID+'/resolve)?)|payroll/(?:grants(?:/'+ID+'/revoke)?|periods|batches(?:/'+ID+'/(?:decision|integrate|handoff))?)|(?:timeclock|access)/grants(?:/'+ID+'/revoke)?|timeclock/records(?:/'+ID+'/void)?|access/(?:zones|checks|authorizations(?:/'+ID+'/revoke)?)|projects(?:/allocations|/costs|/'+ID+'/(?:items|dependencies|events|finance)|/(?:allocations|costs)/'+ID+'/void|/finance-links/'+ID+'/revoke)?|project-items/'+ID+'/events|rentals(?:/'+ID+'/(?:events|billing)|/billing-links/'+ID+'/revoke)?|field-operations/(?:vehicles|sites|jobs(?:/'+ID+'/events)?)|marketing/campaigns(?:/'+ID+'/(?:transition|results))?|commercial-channels|commercial-attributions(?:/'+ID+'/revoke)?|partner-commercial(?:/preview)?|connect/events(?:/'+ID+'/transition)?|commercial-entitlements(?:[?]master_institution='+ID+')?|portal-grants(?:/'+ID+'/revoke)?|portal-publications(?:/'+ID+'/revoke)?|accounting-pendencies(?:/'+ID+'/close)?|service-portal(?:/'+ID+'/updates)?|operations/(?:asset-links(?:/'+ID+'/revoke)?|external-links(?:/'+ID+'/revoke)?|grants(?:/'+ID+'/revoke)?|catalog(?:/'+ID+'/retire)?|orders(?:/'+ID+'/(?:tasks|events|contract-link|finance-link))?|tasks/'+ID+'/events|resources|(?:allocations|costs|effort)(?:/'+ID+'/void)?|(?:contract-links|finance-links)/'+ID+'/revoke))$');
function canonical(v){
 if(Array.isArray(v))return v.map(canonical);
 if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));
 return v;
}
export function createCommercialRetry({limit=64,randomId=()=>crypto.randomUUID(),digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('')}={}){
 const pending=new Map();let generation=0;
 return {
  async prepare(path,method,payload){
   if(method!=='POST'||!PATH.test(path)||!payload||typeof payload!=='object')return null;
   const {request_id,...content}=payload;const epoch=generation;const key=await digest(path+'\0'+JSON.stringify(canonical(content)));if(epoch!==generation)throw Error('Sessão substituída. Consulte os registros novamente.');
   let id=pending.get(key);
   if(!id){if(pending.size>=limit)throw Error('Há operações comerciais pendentes. Confira os registros antes de reiniciar a sessão.');id=typeof request_id==='string'&&/^[0-9a-f-]{36}$/i.test(request_id)?request_id:randomId();pending.set(key,id);}
   return {key,id,payload:{...content,request_id:id}};
  },
  confirm(handle){if(handle&&pending.get(handle.key)===handle.id)pending.delete(handle.key);},
  clear(){generation++;pending.clear();}
 };
}
export function commercialDateBr(value){return typeof value==='string'?value.replace(/^(\d{4})-(\d{2})-(\d{2})$/,'$3/$2/$1'):value??'—';}
export function commercialToday(now=new Date()){
 const fields=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
 return [fields.year,fields.month,fields.day].join('-');
}
