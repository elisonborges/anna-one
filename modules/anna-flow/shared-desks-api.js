'use strict';
const central=require('./central-auth');
const id=x=>{if(!/^\d+$/.test(String(x??''))||!Number.isSafeInteger(Number(x))||Number(x)<1)throw invalid(400,'Identificador inválido');return Number(x)};
const invalid=(status,message)=>Object.assign(Error(message),{status});
const text=(x,max)=>typeof x==='string'?x.trim().slice(0,max):'';
function windowDates(a){
 const parse=x=>{if(x==null||x==='')return null;if(typeof x!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?:[:.]\d+)*Z$/.test(x)||!Number.isFinite(Date.parse(x)))throw invalid(400,'Horário inválido');return new Date(x).toISOString()};
 const starts=parse(a.startsAt),ends=parse(a.endsAt);
 if(starts&&ends&&starts>=ends)throw invalid(400,'Fim deve ser posterior ao início');
 return [starts,ends];
}
const membership=`SELECT DISTINCT l.unit_id FROM flow_organ_units l JOIN flow_organs o ON o.id=l.organ_id
 JOIN flow_centers c ON c.id=o.center_id JOIN flow_client_units u ON u.id=l.unit_id
 JOIN flow_clients cl ON cl.id=u.client_id JOIN flow_clients owner ON owner.id=c.owner_client_id
 WHERE c.id=$1 AND l.active AND o.active AND c.active AND u.active AND cl.active AND owner.active`;
async function handle(req,res,{pool,send}){
 try{
 const master=await central.session(req,pool);
 if(!master)throw invalid(403,'Administração Master necessária');
 const url=new URL(req.url,'http://localhost'),client=id(url.searchParams.get('client')),center=id(url.searchParams.get('center'));
 const allowed=await pool.query('SELECT id FROM flow_centers WHERE id=$1 AND owner_client_id=$2 AND active',[center,client]);
 if(!allowed.rowCount)throw invalid(403,'Central não autorizada');
 if(req.method==='GET'){
  const [groups,destinations,services,members]=await Promise.all([
   pool.query('SELECT g.id,g.name,g.location,g.active,EXISTS(SELECT 1 FROM flow_shared_desk_claims c WHERE c.desk_id=g.id) AS occupied FROM flow_shared_desks g WHERE g.center_id=$1 ORDER BY g.name',[center]),
   pool.query(`SELECT d.id,d.unit_id,d.name,u.name AS unit_name,c.name AS client_name FROM flow_client_destinations d JOIN flow_client_units u ON u.id=d.unit_id JOIN flow_clients c ON c.id=u.client_id WHERE d.active AND d.unit_id IN (${membership}) ORDER BY c.name,u.name,d.name`,[center]),
   pool.query(`SELECT s.id,s.unit_id,s.name FROM flow_client_services s WHERE s.active AND s.unit_id IN (${membership}) ORDER BY s.name`,[center]),
   pool.query('SELECT m.* FROM flow_shared_desk_members m JOIN flow_shared_desks g ON g.id=m.desk_id WHERE g.center_id=$1 ORDER BY m.destination_id',[center])
  ]);
  return send(res,200,{groups:groups.rows,destinations:destinations.rows,services:services.rows,members:members.rows});
 }
 if(req.method!=='POST')throw invalid(405,'Método inválido');
 let raw='';for await(const p of req){raw+=p;if(raw.length>4096)throw invalid(413,'Dados excessivos')};
 let a;try{a=JSON.parse(raw)}catch{throw invalid(400,'JSON inválido')}
 const db=await pool.connect();
 try{
 await db.query('BEGIN');
 // Serialize registry changes against membership removal.
 if(!(await db.query('SELECT id FROM flow_centers WHERE id=$1 AND owner_client_id=$2 AND active FOR UPDATE',[center,client])).rowCount)throw invalid(403,'Central inativa');
 let result;
 if(a.type==='create'){
  const name=text(a.name,100),location=text(a.location,120);
  if(name.length<2)throw invalid(400,'Informe o nome do guichê físico');
  result=await db.query('INSERT INTO flow_shared_desks(center_id,name,location) VALUES($1,$2,$3) RETURNING *',[center,name,location]);
 }else{
  const desk=id(a.deskId);
  // For destination changes, take the runtime lock before the physical desk lock.
  let dest,unit;
  if(a.type==='member'){
   dest=id(a.destinationId);
   const d=await db.query('SELECT unit_id FROM flow_client_destinations WHERE id=$1 AND active AND unit_id IN ('+membership.replaceAll('$1','$2')+')',[dest,center]);
   if(!d.rowCount)throw invalid(403,'Destino fora da central');
   unit=d.rows[0].unit_id;
   await db.query('INSERT INTO flow_client_runtime(unit_id) VALUES($1) ON CONFLICT DO NOTHING',[unit]);
   const rt=await db.query('SELECT state FROM flow_client_runtime WHERE unit_id=$1 FOR UPDATE',[unit]);
   const s=rt.rows[0].state;
   if(s.currents?.[String(dest)]||String(s.current?.destinationId)===String(dest))throw invalid(409,'Conclua o atendimento no guichê antes de alterar o vínculo');
  }
  const g=await db.query('SELECT * FROM flow_shared_desks WHERE id=$1 AND center_id=$2 FOR UPDATE',[desk,center]);
  if(!g.rowCount)throw invalid(403,'Guichê físico não autorizado');
  if(typeof a.active!=='boolean')throw invalid(400,'Estado inválido');
  if(a.type==='group'){
   if(!a.active&&(await db.query('SELECT 1 FROM flow_shared_desk_members WHERE desk_id=$1 AND active',[desk])).rowCount)throw invalid(409,'Revogue os vínculos antes de inativar o guichê');
   const name=text(a.name,100),location=text(a.location,120);if(name.length<2)throw invalid(400,'Nome inválido');
   result=await db.query('UPDATE flow_shared_desks SET name=$1,location=$2,active=$3 WHERE id=$4 RETURNING *',[name,location,a.active,desk]);
  }else if(a.type==='member'){
   const existing=await db.query('SELECT m.* FROM flow_shared_desk_members m WHERE destination_id=$1 FOR UPDATE',[dest]);
   if(existing.rowCount&&String(existing.rows[0].desk_id)!==String(desk)&&existing.rows[0].active)throw invalid(409,'Destino vinculado a outro guichê físico');
   if(!a.active){
    result=await db.query('UPDATE flow_shared_desk_members SET active=false WHERE destination_id=$1 AND desk_id=$2 RETURNING *',[dest,desk]);
   }else{
    if(!g.rows[0].active)throw invalid(409,'Guichê físico inativo');
    if(!Array.isArray(a.serviceIds)||a.serviceIds.length<1||a.serviceIds.length>100)throw invalid(400,'Selecione serviços');
    const services=[...new Set(a.serviceIds.map(id))];
    const allowed=await db.query('SELECT id FROM flow_client_services WHERE unit_id=$1 AND active AND id=ANY($2::bigint[])',[unit,services]);
    if(allowed.rowCount!==services.length)throw invalid(403,'Serviço de outra unidade ou inativo');
    const [starts,ends]=windowDates(a);
    result=await db.query('INSERT INTO flow_shared_desk_members(destination_id,desk_id,service_ids,starts_at,ends_at,active) VALUES($1,$2,$3,$4,$5,true) ON CONFLICT(destination_id) DO UPDATE SET desk_id=EXCLUDED.desk_id,service_ids=EXCLUDED.service_ids,starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,active=true RETURNING *',[dest,desk,services,starts,ends]);
   }
  }else throw invalid(400,'Operação inválida');
 }
 if(!result?.rowCount)throw invalid(404,'Vínculo inexistente');
 await db.query('INSERT INTO flow_admin_audit(action,client_id,details) VALUES($1,$2,$3::jsonb)',['shared_desk_registry',client,JSON.stringify({type:a.type,actor:master.email||'master',record:result.rows[0]})]);
 await db.query('COMMIT');return send(res,200,{saved:result.rows[0]});
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||(e.code==='23505'?409:503),{error:e.status?e.message:e.code==='23505'?'Cadastro duplicado':'Não foi possível configurar o guichê compartilhado'})}
}
module.exports={handle,windowDates};
