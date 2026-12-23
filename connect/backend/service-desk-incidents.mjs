// AnnA Connect server-side adapter. Never expose unit credentials in browser assets.
const ENDPOINT='https://anna-service-desk-api.elisonborg.workers.dev/api/v1/connect/incidents';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const kinds={display:['offline','player_error'],infra:['offline','agent_error']};
export async function forwardServiceDeskIncident(config,event,fetcher=fetch){
 if(config?.enabled!==true)return {result:'disabled'};
 if(!UUID.test(config.institution_id||'')||!Object.hasOwn(kinds,config.source)||!/^sd_evt_[A-Za-z0-9_-]{43}$/.test(config.credential||''))throw Error('Invalid scoped configuration');
 if(!UUID.test(event?.event_id||'')||!UUID.test(event?.device_id||'')||!kinds[config.source].includes(event?.kind)||!Number.isFinite(Date.parse(event?.occurred_at)))throw Error('Invalid incident');
 // A fixed, minimal projection; never transmit diagnostic logs, URLs, credentials or personal fields.
 const payload={institution_id:config.institution_id,source:config.source,event_id:event.event_id,device_id:event.device_id,kind:event.kind,occurred_at:new Date(event.occurred_at).toISOString()};
 const r=await fetcher(ENDPOINT,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+config.credential,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)});
 if([401,403].includes(r.status))return {result:'not_authorized'};
 if(r.status===429)return {result:'quota'};
 if(r.status===409)return {result:'conflict'};
 if(!r.ok)throw Error('Service Desk incident endpoint unavailable');
 const d=await r.json();if(!UUID.test(d.ticket_id||'')||!['created','correlated','replayed'].includes(d.result))throw Error('Invalid Service Desk response');
 return {result:d.result,ticket_id:d.ticket_id};
}
