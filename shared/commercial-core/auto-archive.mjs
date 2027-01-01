// Separate module-specific encrypted format. AES-256-GCM; independent randomly generated recovery keys.
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true}),format='anna-auto-encrypted-v1',MAX=3700000;
const require=(v,m='Conteúdo de recuperação incompatível ou divergente.')=>{if(!v)throw Error(m)};
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x),integer=x=>Number.isSafeInteger(x)&&x>=0;
export const groups=['units','unit_events','customers','fleets','vehicles','appointments','appointment_events','intakes','workshop','quote_links','parts','stock_refs','aftercare','team','labor','contracts','contract_services','institutional','billing','supplements','inspections'];
const index=(rows,key)=>{const m=new Map();for(const r of rows){const k=key(r);require(k!==undefined&&!m.has(k));m.set(k,r)}return m};
const revisions=(rows,key,rev='revision')=>{const m=new Map();for(const r of rows){const k=r[key];require(uuid(k)&&integer(r[rev])&&r[rev]>0);if(!m.has(k))m.set(k,[]);m.get(k).push(r)}for(const a of m.values()){a.sort((x,y)=>x[rev]-y[rev]);require(a.every((r,i)=>r[rev]===i+1))}return m};
const ref=(m,k,n)=>m.get(k)?.[n-1];
const forbidden=new Set(['actor','created_by','token_hash','tokenHash','token','access_token','authorization','request','decided_by','completed_by']);
function clean(x){if(Array.isArray(x)){for(const a of x)clean(a)}else if(x&&typeof x==='object')for(const [k,v] of Object.entries(x)){require(!forbidden.has(k));clean(v)}}
export function validateArchive(p){
 require(p?.format==='anna-auto-snapshot-v1'&&uuid(p.organizationId)&&uuid(p.unitId)&&Number.isFinite(Date.parse(p.generatedAt))&&p.mode==='read_only_archive'&&p.publicAccess===false&&p.records&&Object.keys(p.records).every(k=>groups.includes(k))&&groups.every(k=>['supplements','inspections'].includes(k)&&!Object.hasOwn(p.records,k)||Array.isArray(p.records[k])&&p.records[k].length<=1000));
 const r=p.records,u=r.units[0];require(r.units.length===1&&u?.id===p.unitId&&!u.active&&!u.public_enabled&&/fictícia/i.test(u.name));clean(r);
 for(const k of groups)if(r[k]?.some(x=>Object.hasOwn(x,'id'))){index(r[k],x=>x.id);require(r[k].every(x=>uuid(x.id)));}
 const ue=[...r.unit_events].sort((a,b)=>a.version-b.version);require(ue.length===u.version&&ue.every((x,i)=>x.version===i+1)&&ue.at(-1)?.active===false);
 const cm=index(r.customers,x=>x.id),fm=index(r.fleets,x=>x.id),vm=index(r.vehicles,x=>x.id),am=index(r.appointments,x=>x.id),im=index(r.intakes,x=>x.id);
 for(const x of r.customers)require(/^Cliente fictício [0-9]{1,8}$/i.test(x.label));
 for(const x of r.fleets)require(cm.has(x.customer_id));
 for(const x of r.vehicles)require(cm.has(x.customer_id)&&(!x.fleet_id||fm.get(x.fleet_id)?.customer_id===x.customer_id)&&/^TESTE-[0-9]{4}$/.test(x.plate));
 const ae=revisions(r.appointment_events,'appointment_id','version');for(const x of r.appointments){const e=ae.get(x.id);require(vm.has(x.vehicle_id)&&e?.length===x.version&&e.at(-1)?.status===x.status)}
 for(const k of ae.keys())require(am.has(k));
 for(const x of r.intakes)require(vm.has(x.vehicle_id)&&(!x.appointment_id||am.get(x.appointment_id)?.vehicle_id===x.vehicle_id));
 const ws=revisions(r.workshop,'intake_id'),wsIds=index(r.workshop,x=>x.id);
 for(const [k,a] of ws){require(im.has(k));for(const x of a){const q=x.snapshot?.quote;require(q&&integer(q.totalCents)&&Array.isArray(q.items)&&q.items.every(i=>integer(i.qty)&&integer(i.unitCents))&&q.items.reduce((s,i)=>s+i.qty*i.unitCents,0)===q.totalCents)}}
 for(const [k,a] of ws){for(let n=0;n<a.length;n++){const x=a[n],prev=a[n-1],type=x.exception_action;if(type===null||type===undefined)continue;const d=x.snapshot.lastException,o=x.snapshot.order,b=prev?.snapshot.order;require(['cancel_os','reopen_os','correct_task'].includes(type)&&x.action==='review'&&d?.action===type&&d.commerceChecked===true&&['customer_request','duplicate','wrong_entry','unavailable_part','checked_by_mistake','redo_required','administrative'].includes(d.reason)&&b&&o&&d.previousStatus===b.status&&o.code===b.code&&JSON.stringify(x.snapshot.quote)===JSON.stringify(prev.snapshot.quote));if(type==='cancel_os')require(['waiting','working'].includes(b.status)&&o.status==='canceled'&&o.box===null&&b.done.every(v=>!v)&&o.done.every(v=>!v));if(type==='reopen_os')require(['ready','canceled'].includes(b.status)&&o.status==='waiting'&&o.box===null);if(type==='correct_task')require(b.status==='working'&&o.status==='working'&&integer(d.index)&&b.done[d.index]===true&&o.done[d.index]===false);}}
 const receipts=new Map(),deliveries=new Map();for(const x of r.inspections||[]){const i=im.get(x.intake_id),m=x.phase==='receipt'?receipts:deliveries;require(i&&['receipt','delivery'].includes(x.phase)&&!m.has(x.intake_id)&&integer(x.odometer)&&x.odometer>=i.odometer&&x.document?.confirmed===true&&x.document?.pickupConfirmed===(x.phase==='delivery')&&Array.isArray(x.images)&&x.images.length<=2&&x.images.every(v=>typeof v==='string'&&v.length<=16000&&/^[A-Za-z0-9+/]+={0,2}$/.test(v))&&x.document.photoConsent===(x.images.length>0));if(x.phase==='receipt')require(x.odometer===i.odometer);m.set(x.intake_id,x);}
 for(const [id,a] of ws){if(im.get(id).inspection_required){require(receipts.has(id));if(a.some(x=>x.snapshot.order?.status==='delivered'))require(deliveries.has(id));}}
 const supplemental=index(r.supplements||[],x=>x.id);
 for(const x of supplemental.values()){require(uuid(x.id)&&ref(ws,x.intake_id,x.workshop_revision)?.snapshot.order?.status==='working'&&['service','evaluation'].includes(x.code)&&integer(x.qty)&&x.qty>0&&integer(x.unit_cents)&&x.unit_cents>0&&integer(x.base_cents)&&x.base_cents+x.qty*x.unit_cents<=100000000&&[null,'approve','reject','cancel'].includes(x.decision)&&(x.decision===null?x.decision_source===null:x.decision_source===(x.decision==='cancel'?'master_cancel':'private_link'))&&(!x.completed_at||x.decision==='approve'));}
 for(const [intake,a] of ws)for(const e of a){
  const seen=new Set();for(const x of e.snapshot.supplements||[]){const g=supplemental.get(x.id);require(g&&g.intake_id===intake&&g.completed_at&&g.code===x.code&&g.qty===x.qty&&g.unit_cents===x.unitCents&&!seen.has(x.id));seen.add(x.id)}
  if(['ready','delivered'].includes(e.snapshot.order?.status))require([...supplemental.values()].filter(g=>g.intake_id===intake&&g.completed_at&&Date.parse(g.completed_at)<=Date.parse(e.created_at)).every(g=>seen.has(g.id)));
 }
 for(const x of r.quote_links)require(ref(ws,x.intake_id,x.revision)?.action==='quote'&&(!x.decision_event_id||wsIds.has(x.decision_event_id)));
 const parts=revisions(r.parts,'part_id'),team=revisions(r.team,'professional_id'),labor=revisions(r.labor,'assignment_id'),contracts=revisions(r.contracts,'contract_id'),cases=revisions(r.institutional,'case_id'),bills=revisions(r.billing,'billing_id');
 for(const a of parts.values())for(const x of a)require(vm.has(x.vehicle_id));
 for(const x of r.aftercare)require(ref(ws,x.intake_id,x.delivery_revision)?.snapshot.order?.status==='delivered');revisions(r.aftercare,'intake_id');
 for(const a of labor.values())for(const x of a)require(ref(team,x.professional_id,x.professional_revision)&&ref(ws,x.intake_id,x.workshop_revision));
 for(const a of contracts.values())for(const x of a)require(fm.has(x.fleet_id));
 const services=index(r.contract_services,x=>x.id);index(r.contract_services,x=>x.intake_id);
 for(const x of r.contract_services){const c=ref(contracts,x.contract_id,x.contract_revision),w=ref(ws,x.intake_id,x.workshop_revision);require(c&&w?.snapshot.order?.status==='delivered'&&w.snapshot.quote.totalCents+(w.snapshot.supplements||[]).reduce((a,i)=>a+i.qty*i.unitCents,0)===x.total_cents&&vm.get(im.get(x.intake_id)?.vehicle_id)?.fleet_id===c.fleet_id);}
 for(const a of cases.values())for(const x of a)require(cm.has(x.customer_id)&&(!x.contract_id||ref(contracts,x.contract_id,x.contract_revision)));
 for(const a of bills.values())for(const x of a){const c=ref(cases,x.case_id,x.case_revision),s=services.get(x.service_id);require(c&&s&&c.contract_id===s.contract_id);}
 return p;
}
export function summarizeArchive(p){validateArchive(p);return Object.fromEntries(groups.map(k=>[k,(p.records[k]||[]).length]))}
const random=n=>crypto.getRandomValues(new Uint8Array(n)),b64=x=>{let s='';for(let i=0;i<x.length;i+=8192)s+=String.fromCharCode(...x.subarray(i,i+8192));return btoa(s).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')};
const bytes=(x,max)=>{require(typeof x==='string'&&x.length<=Math.ceil(max*4/3)+4&&/^[A-Za-z0-9_-]+$/.test(x),'Arquivo ou chave inválidos.');return Uint8Array.from(atob(x.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))};
const key=b=>crypto.subtle.importKey('raw',b,'AES-GCM',false,['encrypt','decrypt']);
const aes=async(k,iv,raw,label,decrypt=false)=>new Uint8Array(await crypto.subtle[decrypt?'decrypt':'encrypt']({name:'AES-GCM',iv,additionalData:enc.encode(format+':'+label),tagLength:128},k,raw));
export async function sealArchive(p){validateArchive(p);const plain=enc.encode(JSON.stringify(p));require(plain.length<=MAX,'Cópia excede o limite.');const dek=random(32),iv=random(12),keys=[],slots=[];try{const cipher=await aes(await key(dek),iv,plain,'payload');for(let i=0;i<2;i++){const k=random(32),nonce=random(12);try{keys.push(b64(k));slots.push({iv:b64(nonce),wrapped:b64(await aes(await key(k),nonce,dek,'slot-'+i))})}finally{k.fill(0)}}return {archive:{format,iv:b64(iv),cipher:b64(cipher),slots},keys}}finally{plain.fill(0);dek.fill(0)}}
export async function openArchive(a,recovery){require(a?.format===format&&Array.isArray(a.slots)&&a.slots.length===2,'Formato de backup inválido.');const k=bytes(recovery,32);require(k.length===32,'Chave inválida.');let dek,plain;try{const rk=await key(k);for(let i=0;i<2;i++){try{const iv=bytes(a.slots[i].iv,12),wrapped=bytes(a.slots[i].wrapped,48);if(iv.length===12&&wrapped.length===48){dek=await aes(rk,iv,wrapped,'slot-'+i,true);break}}catch{}}require(dek?.length===32,'Chave não corresponde ao arquivo.');const iv=bytes(a.iv,12),cipher=bytes(a.cipher,MAX+16);require(iv.length===12&&cipher.length>=16,'Arquivo inválido.');plain=await aes(await key(dek),iv,cipher,'payload',true);return validateArchive(JSON.parse(dec.decode(plain)))}finally{k.fill(0);dek?.fill(0);plain?.fill(0)}}
