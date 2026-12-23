const API='https://tnvghprwltbziivlxeod.supabase.co/functions/v1/anna-health-monitor-api';
const AUTH='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
let auth=null, generation=0, locked=false;
async function client(){if(!auth){const sdk=await import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle');auth=sdk.createAuthClient(AUTH)}return auth}
async function token(){
 const c=await client(),r=await c.getSession(),s=r?.data?.session;
 if(!r?.data?.user&&!s?.user)throw Error('Sessão central necessária');
 let v=s?.access_token||s?.token;
 if(typeof v==='string'&&v.split('.').length===3)return v;
 for(const method of ['getJWTToken','getJwtToken','token']){if(typeof c[method]!=='function')continue;try{const j=await c[method]();v=typeof j==='string'?j:j?.token||j?.data?.token||j?.data?.jwt||j?.data?.access_token;if(typeof v==='string'&&v.split('.').length===3)return v}catch{}}
 throw Error('Sessão central necessária');
}
function lock(){if(locked)return;locked=true;generation++;window.dispatchEvent(new CustomEvent('hm-session-locked'))}
async function request(mode,params={},body=null,{lock403=false}={}){
 const seq=generation;
 try{
  if(locked)throw Error('Sessão encerrada');
  const jwt=await token(),u=new URL(API);u.searchParams.set('mode',mode);for(const [k,v] of Object.entries(params))u.searchParams.set(k,v);
  const r=await fetch(u,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+jwt,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout(50000)});
  if(r.status===401||r.status===403&&lock403)lock();
  const j=await r.json().catch(()=>null);if(seq!==generation||locked)throw Error('Sessão encerrada');
  if(!r.ok)throw Error(j?.error||'Consulta indisponível');return j;
 }catch(e){if(mode==='context'||String(e.message).includes('Sessão central necessária'))lock();return {error:{message:String(e.message||'Consulta indisponível')}}}
}
export function summarySamples(items){
 const result=[];for(const v of items||[]){const latest={service_code:v.service_code,checked_at:v.checked_at,healthy:v.healthy,latency_ms:v.latency_ms,details:v.details};const recent=Array.isArray(v.recent_samples)?v.recent_samples:[];result.push(...(recent.length?recent:[latest]))}return result.sort((a,b)=>(Date.parse(b.checked_at)||0)-(Date.parse(a.checked_at)||0));
}
export const HM={
 summarySamples,
 async context(){locked=false;return request('context',{},null,{lock403:true})},
 incidents(org){return request('incidents',{institution_id:org})},
 incidentTickets(org){return request('incident_ticket_candidates',{institution_id:org})},
 saveIncident(org,body){return request('incidents',{institution_id:org},body)},
 institutionWatch(org){return request('institution_watch',{institution_id:org})},
 institutionWatchAudit(org){return request('institution_watch_audit',{institution_id:org})},
 saveInstitutionWatch(org,body){return request('institution_watch',{institution_id:org},body)},
 alerts(){return request('alerts',{},null,{lock403:true})},
 alertAudit(){return request('alert_audit',{},null,{lock403:true})},
 saveAlert(body){return request('alerts',{},body,{lock403:true})},
 summary(days){return request('summary',{days:String(days)},null,{lock403:true})},
 read(mode,limit,source){return request(mode,{limit:String(limit),...(source?{source}:{})},null,{lock403:true})},
 monitors(org){return request('monitors',{institution_id:org})},
 mutate(org,body){return request('monitors',{institution_id:org},body)},
 async recheck(){return request('context',{},null,{lock403:true})},
 async logout(){lock();try{await (await client()).signOut()}catch{}location.href='../login-neon.html'},
 token
};
window.HM=HM;
window.dispatchEvent(new Event('hm-ready'));
