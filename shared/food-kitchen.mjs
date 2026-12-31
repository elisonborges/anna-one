// Read-only planning projection. Order status remains whole-order, never inferred by station.
export const STATIONS={kitchen:'Cozinha',drinks:'Bebidas',desserts:'Sobremesas'};
export const DEFAULT_PREP=20;
export function preparationFields(item){
 if(item.station!==undefined&&!Object.hasOwn(STATIONS,item.station))throw new RangeError('Setor de preparo inválido.');
 if(item.prepMinutes!==undefined&&(!Number.isInteger(item.prepMinutes)||item.prepMinutes<1||item.prepMinutes>180))throw new RangeError('Tempo de preparo entre 1 e 180 minutos.');
 return {...(item.station!==undefined?{station:item.station}:{}),...(item.prepMinutes!==undefined?{prepMinutes:item.prepMinutes}:{})};
}
const minutes=x=>Number.isInteger(x)&&x>=1&&x<=180?x:DEFAULT_PREP;
export const stationOf=x=>Object.hasOwn(STATIONS,x?.station)?x.station:'kitchen';
export function dueAt(o){
 const s=o.quote?.scheduledFor;
 if(s&&/^20\d{2}-\d{2}-\d{2}$/.test(s.date)&&/^\d{2}:\d{2}$/.test(s.time)){const d=Date.parse(s.date+'T'+s.time+':00-03:00');if(Number.isFinite(d))return d;}
 const created=Date.parse(o.createdAt);
 if(!Number.isFinite(created))return null;
 return created+60000*Math.max(1,...(o.quote?.items||[]).map(x=>minutes(x.prepMinutes)));
}
export function planning(o,now=Date.now()){
 const due=dueAt(o),created=Date.parse(o.createdAt),started=Date.parse(o.preparingAt);
 const lead=Math.max(1,...(o.quote?.items||[]).map(x=>minutes(x.prepMinutes)));
 const until=due===null?null:Math.ceil((due-now)/60000);
 const pending=['received','confirmed','preparing'].includes(o.status);
 return {due,lead,until,elapsed:Number.isFinite(created)?Math.max(0,Math.floor((now-created)/60000)):null,preparing:Number.isFinite(started)&&o.status==='preparing'?Math.max(0,Math.floor((now-started)/60000)):null,
 state:!pending?'finished':until===null?'unknown':due<now?'late':until<=5?'urgent':o.quote?.scheduledFor&&until>lead?'scheduled':'normal'};
}
export const stationLines=(o,station='all')=>(o.quote?.items||[]).filter(x=>station==='all'||stationOf(x)===station);
export function sortKitchen(orders,station='all'){return orders.filter(o=>stationLines(o,station).length).slice().sort((a,b)=>(dueAt(a)??Infinity)-(dueAt(b)??Infinity)||String(a.createdAt).localeCompare(String(b.createdAt))||String(a.code).localeCompare(String(b.code)));}
