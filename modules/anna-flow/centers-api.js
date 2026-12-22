'use strict';
const auth=require('./auth-api'),central=require('./central-auth');
const id=x=>typeof x!=='boolean'&&x!==null&&String(x).trim()!==''&&Number.isSafeInteger(Number(x))&&Number(x)>0?Number(x):null;
const name=x=>typeof x==='string'?x.trim().replace(/\s+/g,' '):'';
class Invalid extends Error{constructor(status,message){super(message);this.status=status}}
const reject=(status,message)=>{throw new Invalid(status,message)};
async function read(req){let s='';for await(const p of req){s+=p;if(s.length>4096)reject(413,'Dados excessivos')}try{return JSON.parse(s)}catch{reject(400,'JSON inválido')}}
async function handle(req,res,{pool,send}){
 try{
  const institutional=await auth.session(req,pool);
  const master=institutional?null:await central.session(req,pool);
  if(!master&&institutional?.role!=='admin')return send(res,403,{error:'Administrador autorizado necessário'});
  const requested=id(new URL(req.url,'http://localhost').searchParams.get('client'));
  const cid=master?requested:id(institutional.client_id);
  if(!cid||(!master&&requested&&requested!==cid))return send(res,403,{error:'Instituição não autorizada'});
  const allowed=await pool.query('SELECT id,name FROM flow_clients WHERE id=$1 AND active=true',[cid]);
  if(!allowed.rowCount)return send(res,403,{error:'Instituição inativa'});
  if(req.method==='GET'){
   const [centers,organs,links,units,participants]=await Promise.all([
    pool.query('SELECT id,name,active FROM flow_centers WHERE owner_client_id=$1 ORDER BY name,id',[cid]),
    pool.query('SELECT o.id,o.center_id,o.name,o.active,o.participant_client_id FROM flow_organs o JOIN flow_centers c ON c.id=o.center_id WHERE c.owner_client_id=$1 ORDER BY o.name,o.id',[cid]),
    pool.query('SELECT l.organ_id,l.unit_id,l.active FROM flow_organ_units l JOIN flow_organs o ON o.id=l.organ_id JOIN flow_centers c ON c.id=o.center_id WHERE c.owner_client_id=$1 AND ($2::boolean OR l.participant_client_id=$1) ORDER BY l.organ_id,l.unit_id',[cid,!!master]),
    pool.query('SELECT u.id,u.name,u.client_id FROM flow_client_units u JOIN flow_clients c ON c.id=u.client_id WHERE u.active=true AND c.active=true AND ($2::boolean OR u.client_id=$1) ORDER BY u.name,u.id',[cid,!!master]),
    master?pool.query('SELECT id,name FROM flow_clients WHERE active=true ORDER BY name,id'):Promise.resolve(allowed)
   ]);
   return send(res,200,{institution:allowed.rows[0],master:!!master,centers:centers.rows,organs:organs.rows,links:links.rows,units:units.rows,participants:participants.rows});
  }
  if(req.method!=='POST')return send(res,405,{error:'Método não permitido'});
  const a=await read(req);if(!a||typeof a!=='object'||Array.isArray(a))reject(400,'Operação inválida');
  const cx=await pool.connect();
  try{
   await cx.query('BEGIN');
   const center=async(centerId)=>{if(!id(centerId))reject(400,'Selecione a central');const q=await cx.query('SELECT * FROM flow_centers WHERE id=$1 AND owner_client_id=$2 FOR UPDATE',[id(centerId),cid]);if(!q.rowCount)reject(404,'Central não autorizada');return q.rows[0]};
   const organ=async(organId)=>{if(!id(organId))reject(400,'Selecione o órgão');const q=await cx.query('SELECT o.* FROM flow_organs o JOIN flow_centers c ON c.id=o.center_id WHERE o.id=$1 AND c.owner_client_id=$2 FOR UPDATE OF c,o',[id(organId),cid]);if(!q.rowCount)reject(404,'Órgão não autorizado');if(!master&&Number(q.rows[0].participant_client_id)!==cid)reject(403,'Vínculo interinstitucional exige administração Master');return q.rows[0]};
   const validName=()=>{const n=name(a.name);if(n.length<2||n.length>120)reject(400,'Nome deve ter entre 2 e 120 caracteres');return n};
   const validActive=()=>{if(typeof a.active!=='boolean')reject(400,'Estado inválido');return a.active};
   let q,detail={type:a.type};
   switch(a.type){
    case 'center_create':q=await cx.query('INSERT INTO flow_centers(owner_client_id,name) VALUES($1,$2) RETURNING id,name,active',[cid,validName()]);break;
    case 'center_update':{const c=await center(a.centerId);const enabled=validActive();if(!enabled&&(await cx.query('SELECT 1 FROM flow_organs WHERE center_id=$1 AND active=true LIMIT 1',[c.id])).rowCount)reject(409,'Inative os órgãos antes de inativar a central');q=await cx.query('UPDATE flow_centers SET name=$1,active=$2 WHERE id=$3 AND owner_client_id=$4 RETURNING id,name,active',[validName(),enabled,c.id,cid]);break}
    case 'organ_create':{const c=await center(a.centerId);if(!c.active)reject(409,'Central inativa');const participant=a.participantId==null?cid:id(a.participantId);if(!participant||(!master&&participant!==cid))reject(403,'Instituição participante não autorizada');if(!(await cx.query('SELECT 1 FROM flow_clients WHERE id=$1 AND active=true',[participant])).rowCount)reject(400,'Instituição participante inativa');q=await cx.query('INSERT INTO flow_organs(center_id,participant_client_id,name) VALUES($1,$2,$3) RETURNING id,name,active,participant_client_id',[c.id,participant,validName()]);break}
    case 'organ_update':{const o=await organ(a.organId);const c=await center(o.center_id);const enabled=validActive();if(enabled&&!c.active)reject(409,'Central inativa');if(!enabled&&(await cx.query('SELECT 1 FROM flow_organ_units WHERE organ_id=$1 AND active=true LIMIT 1',[o.id])).rowCount)reject(409,'Desvincule as unidades antes de inativar o órgão');q=await cx.query('UPDATE flow_organs SET name=$1,active=$2 WHERE id=$3 RETURNING id,name,active',[validName(),enabled,o.id]);break}
    case 'unit_link':{const o=await organ(a.organId);const c=await center(o.center_id);const enabled=validActive(),uid=id(a.unitId);if(!uid)reject(400,'Selecione uma unidade');if(enabled&&(!o.active||!c.active))reject(409,'Central ou órgão inativo');const u=await cx.query('SELECT id FROM flow_client_units WHERE id=$1 AND client_id=$2 AND ($3::boolean=false OR active=true)',[uid,o.participant_client_id,enabled]);if(!u.rowCount)reject(403,'Unidade não pertence à instituição participante');if(!enabled){const dependencies=await cx.query(`SELECT 1 FROM flow_center_routes r JOIN flow_client_services s ON s.id=r.source_service_id JOIN flow_client_services t ON t.id=r.target_service_id WHERE r.center_id=$1 AND r.active AND (s.unit_id=$2 OR t.unit_id=$2) UNION ALL SELECT 1 FROM flow_center_device_services g JOIN flow_devices d ON d.id=g.device_id JOIN flow_client_services s ON s.id=g.service_id WHERE g.center_id=$1 AND g.active AND (d.unit_id=$2 OR s.unit_id=$2) UNION ALL SELECT 1 FROM flow_shared_desk_members m JOIN flow_shared_desks g ON g.id=m.desk_id JOIN flow_client_destinations d ON d.id=m.destination_id WHERE g.center_id=$1 AND m.active AND d.unit_id=$2 LIMIT 1`,[c.id,uid]);if(dependencies.rowCount)reject(409,'Revogue rotas, equipamentos e guichês compartilhados antes de desvincular a unidade');}q=await cx.query('INSERT INTO flow_organ_units(organ_id,participant_client_id,unit_id,active) VALUES($1,$2,$3,$4) ON CONFLICT(organ_id,unit_id) DO UPDATE SET active=EXCLUDED.active RETURNING organ_id,unit_id,active',[o.id,o.participant_client_id,uid,enabled]);break}
    default:reject(400,'Operação inválida');
   }
   detail={...detail,record:q.rows[0],actor:master?'master':String(institutional.id)};
   await cx.query('INSERT INTO flow_admin_audit(action,client_id,details) VALUES($1,$2,$3::jsonb)',['center_registry',cid,JSON.stringify(detail)]);
   await cx.query('COMMIT');return send(res,200,{saved:q.rows[0]});
  }catch(e){await cx.query('ROLLBACK').catch(()=>{});throw e}finally{cx.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status|| (e.code==='23505'?409:503),{error:e.status?e.message:e.code==='23505'?'Nome já cadastrado nesta central ou instituição':'Não foi possível concluir o cadastro'})}
}
module.exports={handle};
