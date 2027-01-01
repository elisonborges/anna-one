export const labels={received:'Recebido; aguardando vistoria/orçamento',quote_pending:'Aguardando aceite',quote_approved:'Orçamento aprovado',quote_rejected:'Orçamento recusado',waiting:'Aguardando box',working:'Em execução',ready:'Pronto para retirada',delivered:'Entregue',canceled:'Cancelada'};
const latest=(rows,key)=>{const m=new Map();for(const x of rows||[])if(!m.has(x[key])||m.get(x[key]).revision<x.revision)m.set(x[key],x);return m};
export function dashboard(state,events,forecasts,now=Date.now()){
 if(!state||!Array.isArray(events)||!Array.isArray(forecasts))return null;
 const work=latest(events,'intakeId'),pred=latest(forecasts,'intakeId'),reopens=latest(events.filter(e=>e.action==='reopen_os'),'intakeId');
 const rows=state.intakes.map(i=>{const w=work.get(i.id),q=w?.snapshot.quote,o=w?.snapshot.order,f=pred.get(i.id),v=state.vehicles.find(x=>x.id===i.vehicleId),status=o?.status||(q?('quote_'+(q.status==='awaiting'?'pending':q.status)):'received'),editable=['waiting','working'].includes(status),stale=!!f&&!!reopens.get(i.id)&&f.workshopRevision<reopens.get(i.id).revision,expected=editable&&!stale&&f?f.expectedAt:null,late=!!expected&&Date.parse(expected)<now;
 return {id:i.id,code:o?.code||i.code,plate:v?.plate||'Veículo',status,group:['delivered','canceled'].includes(status)?'closed':status==='ready'?'ready':status==='working'?'working':'waiting',box:o?.box||null,revision:w?.revision||0,forecast:f||null,expectedAt:expected,stale,late,editable,createdAt:i.createdAt};});
 rows.sort((a,b)=>Number(b.late)-Number(a.late)||(a.expectedAt?Date.parse(a.expectedAt):Infinity)-(b.expectedAt?Date.parse(b.expectedAt):Infinity)||Date.parse(a.createdAt)-Date.parse(b.createdAt));
 const counts={waiting:0,working:0,late:0,ready:0,closed:0,active:0};for(const r of rows){counts[r.group]++;if(r.group!=='closed')counts.active++;if(r.late)counts.late++}return {rows,counts};
}
