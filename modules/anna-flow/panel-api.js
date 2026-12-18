'use strict';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function handle(req,res,{pool,send,deviceApi}){
 if(req.method!=='GET')return send(res,405,{error:'Método não permitido'});
 const url=new URL(req.url,'http://localhost'),key=url.searchParams.get('key')||'';
 if(!uuid.test(key))return send(res,400,{error:'Painel inválido'});
 try{
 const p=await pool.query('SELECT p.id,p.unit_id,p.name,p.theme,p.notice,p.messages,u.name AS unit_name,c.name AS client_name FROM flow_signage_profiles p JOIN flow_client_units u ON u.id=p.unit_id JOIN flow_clients c ON c.id=u.client_id WHERE p.public_key=$1 AND p.active=true AND u.active=true AND c.active=true',[key]);
 if(!p.rowCount)return send(res,404,{error:'Painel indisponível'});
 const row=p.rows[0];
 const guarded=await pool.query("SELECT id FROM flow_devices WHERE panel_id=$1 AND kind='tv' LIMIT 1",[row.id]);
 let linked=null;
 if(guarded.rowCount){linked=await deviceApi.device(req,pool);if(!linked||linked.kind!=='tv'||Number(linked.panel_id)!==Number(row.id))return send(res,403,{error:'Painel vinculado a dispositivo autorizado'});await pool.query('UPDATE flow_devices SET last_seen=now() WHERE id=$1',[linked.id])}
 const links=await pool.query('SELECT s.id,s.name FROM flow_panel_service_links l JOIN flow_client_services s ON s.id=l.service_id WHERE l.panel_id=$1 AND s.unit_id=$2 AND s.active=true ORDER BY s.name',[row.id,row.unit_id]);
 const media=await pool.query('SELECT video_url,enabled FROM flow_signage_media WHERE panel_id=$1',[row.id]);
 const shared=linked?await require('./center-sharing').deviceServices(pool,linked.id):[];
 const services=[...links.rows,...shared.filter(s=>!links.rows.some(x=>Number(x.id)===Number(s.id))).map(s=>({id:s.id,name:s.client_name+' · '+s.unit_name+' · '+s.name}))];
 const units=[...new Set([String(row.unit_id),...shared.map(s=>String(s.unit_id))])];
 const runtime=await pool.query('SELECT unit_id,revision,state FROM flow_client_runtime WHERE unit_id=ANY($1::bigint[]) ORDER BY unit_id',[units]);
 const revision=JSON.stringify([services.map(s=>s.id),runtime.rows.map(r=>[r.unit_id,r.revision])]);
 const state={queue:[],currents:{},history:[]};
 for(const r of runtime.rows){const v=r.state||{};state.queue.push(...(v.queue||[]));state.history.push(...(v.history||[]));Object.assign(state.currents,v.currents||{});if(v.current?.destinationId&&!state.currents[String(v.current.destinationId)])state.currents[String(v.current.destinationId)]=v.current;}
 state.history.sort((a,b)=>Date.parse(b.calledAt||b.issuedAt||0)-Date.parse(a.calledAt||a.issuedAt||0));
 const allowed=new Set(services.map(x=>Number(x.id)));
 const queue=(state.queue||[]).filter(x=>allowed.has(Number(x.serviceId)));
 const allActive=Object.values(state.currents||{});
 if(state.current?.destinationId&&!allActive.some(x=>Number(x.destinationId)===Number(state.current.destinationId)))allActive.push(state.current);
 const active=allActive.filter(x=>allowed.has(Number(x.serviceId))).sort((a,b)=>Date.parse(b.recalledAt||b.calledAt||0)-Date.parse(a.recalledAt||a.calledAt||0));
 const last=state.lastCall;
 const current=last&&active.some(x=>x.code===last.code&&Number(x.destinationId)===Number(last.destinationId))?active.find(x=>x.code===last.code&&Number(x.destinationId)===Number(last.destinationId)):active[0]||null;
 const history=(state.history||[]).filter(x=>allowed.has(Number(x.serviceId))).slice(0,6).map(x=>({code:x.code,status:x.status,destination:x.destination,serviceId:x.serviceId}));
 return send(res,200,{revision,profile:{name:row.name,theme:row.theme,notice:row.notice,messages:row.messages,unit:row.unit_name,client:row.client_name},media:media.rows[0]||{video_url:'',enabled:false},services,waiting:queue.length,byService:services.map(s=>({id:s.id,name:s.name,waiting:queue.filter(x=>Number(x.serviceId)===Number(s.id)).length})),current:current?{code:current.code,destination:current.destination,destinationId:current.destinationId,serviceId:current.serviceId,calledAt:current.calledAt,recalledAt:current.recalledAt,recallCount:current.recallCount||0}:null,active:active.map(x=>({code:x.code,destination:x.destination,destinationId:x.destinationId,serviceId:x.serviceId,calledAt:x.calledAt,recalledAt:x.recalledAt})),history});
 }catch(e){return send(res,503,{error:'Consulta indisponível'})}
}
module.exports=handle;
