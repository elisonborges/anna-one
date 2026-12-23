// Read-only cross-module history: same verified Portal JWT, exact organization.
const SD='https://anna-service-desk-api.elisonborg.workers.dev';
const protocol=/^[A-Z][A-Z0-9]{1,7}-[0-9]{2}(?:[0-9]{2})?-[0-9]{6,19}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const labels={open:'Aberto',in_progress:'Em atendimento',pending:'Pendente',resolved:'Resolvido',closed:'Encerrado'};
export const maintenanceStatus=s=>labels[s]||'—';
export function maintenanceLink(code){return typeof code==='string'&&protocol.test(code)?'/service-desk/chamado.html?protocolo='+encodeURIComponent(code):null;}
export async function readMaintenance({token,org,asset,offset=0},fetcher=fetch){
 if(!token||!uuid.test(org)||!uuid.test(asset)||!Number.isInteger(offset)||offset<0||offset>100000)throw Error('Selecione um equipamento autorizado.');
 let r;try{r=await fetcher(SD+'/v1/inventory/assets/'+asset+'/history?offset='+offset,{headers:{Authorization:'Bearer '+token,'X-Institution-Id':org},method:'GET',credentials:'omit',redirect:'error',cache:'no-store'});}catch{throw Error('Service Desk temporariamente indisponível.');}
 if(r.status===401||r.status===403)throw Error('Histórico indisponível: exige acesso autorizado aos dois módulos e à organização.');
 if(r.status===404)throw Error('Equipamento não encontrado ou sem acesso.');
 if(!r.ok)throw Error('Service Desk temporariamente indisponível.');
 const data=await r.json();
 if(typeof data.enabled!=='boolean'||typeof data.has_more!=='boolean'||!Array.isArray(data.items)||data.items.length>20||(!data.enabled&&data.items.length)||data.items.some(t=>!maintenanceLink(t.protocol)||!Object.hasOwn(labels,t.status)||typeof t.category!=='string'||!Number.isFinite(Date.parse(t.created_at))||!Number.isFinite(Date.parse(t.linked_at))))throw Error('Resposta do Service Desk inválida.');
 return data;
}
