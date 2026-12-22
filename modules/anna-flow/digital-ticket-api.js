'use strict';
const crypto=require('node:crypto'),auth=require('./auth-api'),mail=require('./report-mail');
const defaults=Object.freeze({enabled:false,print_qr:false,validity_minutes:360});
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const hash=token=>crypto.createHash('sha256').update(token).digest('hex');
const invalid=(status,message)=>Object.assign(Error(message),{status});
const id=v=>/^\d+$/.test(String(v??''))&&Number.isSafeInteger(Number(v))&&Number(v)>0;
const noTicket='Senha digital inválida, vencida ou revogada.';
function normalizePolicy(a){
 if(!a||typeof a.enabled!=='boolean'||typeof a.print_qr!=='boolean'||(!a.enabled&&a.print_qr)||!Number.isInteger(a.validity_minutes)||a.validity_minutes<30||a.validity_minutes>2880)throw invalid(400,'Política de senha digital inválida');
 return {enabled:a.enabled,print_qr:a.print_qr,validity_minutes:a.validity_minutes}
}
async function policy(db,unit,lock=false,raw=false){
 const q=await db.query('SELECT enabled,print_qr,validity_minutes FROM flow_digital_ticket_policies WHERE unit_id=$1'+(raw?'':" AND flow_feature_allowed(unit_id,'digital_ticket')")+(lock?' FOR SHARE':''),[unit]);
 return q.rows?.[0]||defaults;
}
async function issue(db,scope,ticket,providedToken){
 const p=await policy(db,scope.id,true);
 if(!p.enabled)return null;
 const token=providedToken??crypto.randomBytes(32).toString('base64url');
 if(!tokenPattern.test(token))throw Error('Token digital inválido');
 const q=await db.query(`INSERT INTO flow_digital_tickets(journey_id,client_id,origin_unit_id,code,priority,token_hash,expires_at)
 VALUES($1,$2,$3,$4,$5,$6,now()+make_interval(mins=>$7::integer)) RETURNING expires_at`,
 [ticket.journeyId,scope.client_id,scope.id,ticket.code,ticket.priority,hash(token),p.validity_minutes]);
 return {token,expiresAt:q.rows[0].expires_at,printQr:p.print_qr};
}
async function read(req,limit=2048){let body='';for await(const c of req){body+=c;if(body.length>limit)throw invalid(413,'Solicitação muito grande')}try{return JSON.parse(body)}catch{throw invalid(400,'Solicitação inválida')}}
const states={issue:'em_espera',call:'chamada',recall:'chamada',transfer:'encaminhada',return_queue:'em_espera',no_show:'nao_comparecimento',finish:'concluida',cancel:'cancelada'};
function project(ticket,events){
 // Never return database IDs, raw event fields, reason, health/payment or reception records.
 const timeline=events.slice().reverse().map(e=>({kind:e.kind,status:states[e.kind]||'em_espera',at:e.occurred_at,institution:e.institution,unit:e.unit_name,service:e.service_name,destination:['call','recall','finish','no_show'].includes(e.kind)?e.destination_name||null:null}));
 const latest=timeline.at(-1);
 return {code:ticket.code,priority:ticket.priority,expiresAt:ticket.expires_at,status:latest?.status||'em_espera',institution:latest?.institution||null,unit:latest?.unit||null,service:latest?.service||null,destination:latest?.destination||null,updatedAt:latest?.at||ticket.created_at,timeline};
}
const eventSQL=`SELECT e.kind,e.occurred_at,c.name AS institution,u.name AS unit_name,s.name AS service_name,d.name AS destination_name
 FROM flow_journey_events e
 JOIN flow_client_units u ON u.id=CASE WHEN e.kind='transfer' THEN COALESCE(e.target_unit_id,e.unit_id) ELSE e.unit_id END
 JOIN flow_clients c ON c.id=u.client_id
 LEFT JOIN flow_client_services s ON s.id=CASE WHEN e.kind='transfer' THEN COALESCE(e.target_service_id,e.service_id) ELSE e.service_id END AND s.unit_id=u.id
 LEFT JOIN flow_client_destinations d ON d.id=e.destination_id AND d.unit_id=u.id
 WHERE e.journey_id=$1 AND (e.kind<>'transfer' OR e.target_unit_id IS NULL OR e.target_unit_id=e.unit_id)
 ORDER BY e.id DESC LIMIT 101`;
// Limit invalid/valid public consultations. Never keep raw tokens in memory keys.
function limiter(maxKeys,limit,windowMs){
 const buckets=new Map();
 return (key,now=Date.now())=>{
  let b=buckets.get(key);
  if(!b||b.until<=now){
   if(buckets.size>=maxKeys){for(const [k,v] of buckets)if(v.until<=now)buckets.delete(k);if(buckets.size>=maxKeys&&!buckets.has(key))return false}
   b={until:now+windowMs,count:0};buckets.set(key,b)
  }
  if(b.count>=limit)return false;b.count++;return true
 }
}
const allowAddress=limiter(4096,1200,60000),allowToken=limiter(8192,15,60000);
async function publicLookup(req,res,{pool,send}){
 try{
  if(req.method!=='POST')throw invalid(405,'Use a página de acompanhamento.');
  if(!allowAddress(req.socket?.remoteAddress||'unknown'))throw invalid(429,'Muitas consultas. Aguarde um minuto.');
  const a=await read(req,200);
  if(!a||typeof a.token!=='string'||!tokenPattern.test(a.token))throw invalid(404,noTicket);
  const digest=hash(a.token);
  if(!allowToken(digest))throw invalid(429,'Muitas consultas. Aguarde um minuto.');
  // One SQL snapshot prevents returning a ticket revoked before the read begins.
  const cx=await pool.connect();
  try{
   await cx.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const q=await cx.query('SELECT journey_id,code,priority,created_at,expires_at FROM flow_digital_tickets WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now() AND EXISTS(SELECT 1 FROM flow_client_units u JOIN flow_clients c ON c.id=u.client_id WHERE u.id=flow_digital_tickets.origin_unit_id AND u.client_id=flow_digital_tickets.client_id AND u.active AND c.active)',[digest]);
   if(!q.rowCount)throw invalid(404,noTicket);
   const ticket=q.rows[0],events=await cx.query(eventSQL,[ticket.journey_id]);
   const result=project(ticket,events.rows.slice(0,100));result.timelineLimited=events.rows.length>100;
   if(result.status==='concluida'){const p=await cx.query("SELECT p.protocol_code,p.completed_at,COALESCE(c.enabled AND flow_feature_allowed(t.origin_unit_id,'reports') AND p.completed_at+make_interval(hours=>c.request_hours)>now(),false) AS report_enabled FROM flow_journey_protocols p JOIN flow_digital_tickets t ON t.journey_id=p.journey_id LEFT JOIN flow_journey_report_policies c ON c.unit_id=t.origin_unit_id WHERE p.journey_id=$1",[ticket.journey_id]);if(p.rowCount){result.protocol=p.rows[0].protocol_code;result.completedAt=p.rows[0].completed_at;result.reportAvailable=p.rows[0].report_enabled===true&&mail.ready()}}
   await cx.query('COMMIT');
   return send(res,200,result);
  }catch(e){await cx.query('ROLLBACK').catch(()=>{});throw e}finally{cx.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Acompanhamento temporariamente indisponível.'})}
}
async function settings(req,res,{pool,send}){
 try{
 const u=await auth.session(req,pool)||await auth.adminPageSession(req,pool);
 if(!u||u.role!=='admin')throw invalid(403,'Administrador institucional necessário');
 const unit=new URL(req.url,'http://localhost').searchParams.get('unit');
 if(!unit&&req.method==='GET'){
  const q=await pool.query('SELECT un.id,un.name FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id AND un.client_id=a.client_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND un.active AND c.active ORDER BY un.name',[u.id,u.client_id]);return send(res,200,{units:q.rows})
 }
 if(!id(unit))throw invalid(400,'Unidade inválida');
 const scoped=async(db)=>db.query('SELECT 1 FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id AND un.client_id=a.client_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND a.unit_id=$3 AND un.active AND c.active',[u.id,u.client_id,unit]);
 if(!(await scoped(pool)).rowCount)throw invalid(403,'Unidade não autorizada');
 if(req.method==='GET'){
  const code=new URL(req.url,'http://localhost').searchParams.get('code')?.trim()||null;
  if(code&&(!/^[A-Za-z0-9-]{1,64}$/.test(code)))throw invalid(400,'Código inválido');
  const [p,q]=await Promise.all([policy(pool,unit,false,true),pool.query('SELECT journey_id,code,priority,created_at,expires_at FROM flow_digital_tickets WHERE origin_unit_id=$1 AND client_id=$2 AND revoked_at IS NULL AND expires_at>now() AND ($3::text IS NULL OR code=$3) ORDER BY created_at DESC,journey_id LIMIT 100',[unit,u.client_id,code])]);
  return send(res,200,{policy:p,tickets:q.rows})
 }
 if(req.method!=='POST')throw invalid(405,'Método inválido');
 const a=await read(req),cx=await pool.connect();
 try{
 await cx.query('BEGIN');
 if(!(await scoped(cx)).rowCount)throw invalid(403,'Unidade não autorizada');
 if(a?.action==='policy'){
  const p=normalizePolicy(a);
  await cx.query('INSERT INTO flow_digital_ticket_policies(unit_id,enabled,print_qr,validity_minutes) VALUES($1,$2,$3,$4) ON CONFLICT(unit_id) DO UPDATE SET enabled=EXCLUDED.enabled,print_qr=EXCLUDED.print_qr,validity_minutes=EXCLUDED.validity_minutes,updated_at=now()',[unit,p.enabled,p.print_qr,p.validity_minutes]);
  await cx.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['digital_ticket_policy',u.client_id,unit,JSON.stringify({actorId:u.id,...p})]);
  await cx.query('COMMIT');return send(res,200,{policy:p})
 }
 if(!['revoke','renew'].includes(a?.action)||!uuid.test(String(a.journeyId||'')))throw invalid(400,'Ação inválida');
 let result;
 if(a.action==='revoke'){
  const q=await cx.query('UPDATE flow_digital_tickets SET revoked_at=now() WHERE journey_id=$1 AND origin_unit_id=$2 AND client_id=$3 AND revoked_at IS NULL AND expires_at>now() RETURNING code',[a.journeyId,unit,u.client_id]);
  if(!q.rowCount)throw invalid(404,'Senha digital ativa não encontrada');result={revoked:true,code:q.rows[0].code}
 }else{
  const p=await policy(cx,unit,true);if(!p.enabled)throw invalid(409,'Habilite a senha digital antes de renovar o QR.');
  const token=crypto.randomBytes(32).toString('base64url');
  const q=await cx.query('UPDATE flow_digital_tickets SET token_hash=$4,expires_at=now()+make_interval(mins=>$5::integer) WHERE journey_id=$1 AND origin_unit_id=$2 AND client_id=$3 AND revoked_at IS NULL AND expires_at>now() RETURNING code,expires_at',[a.journeyId,unit,u.client_id,hash(token),p.validity_minutes]);
  if(!q.rowCount)throw invalid(404,'Senha digital ativa não encontrada');result={code:q.rows[0].code,token,expiresAt:q.rows[0].expires_at,printQr:p.print_qr}
 }
 await cx.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['digital_ticket_'+a.action,u.client_id,unit,JSON.stringify({actorId:u.id,journeyId:a.journeyId})]);
 await cx.query('COMMIT');return send(res,200,result)
 }catch(e){await cx.query('ROLLBACK').catch(()=>{});throw e}finally{cx.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Configuração de senha digital indisponível.'})}
}
module.exports={policy,issue,publicLookup,settings,hash,project,eventSQL,normalizePolicy,limiter};
