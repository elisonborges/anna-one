'use strict';
const crypto=require('node:crypto'),auth=require('./auth-api'),digital=require('./digital-ticket-api'),mail=require('./report-mail');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i,tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const defaults={enabled:false,request_hours:24,link_minutes:30};
const fail=(status,message)=>{throw Object.assign(Error(message),{status})},same=(a,b)=>String(a)===String(b);
const noRequest='Solicitação indisponível, vencida ou revogada.';
const id=x=>/^\d+$/.test(String(x??''))&&Number.isSafeInteger(Number(x))&&Number(x)>0;
function secret(){const k=process.env.FLOW_REPORT_KEY||process.env.FLOW_ADMIN_TOKEN;if(typeof k!=='string'||k.length<24)fail(503,'Relatórios temporariamente indisponíveis.');return k}
function mac(label,values){return crypto.createHmac('sha256',secret()).update(JSON.stringify(['flow-report-v1',label,...values])).digest()}
const emailHash=email=>mac('email',[email]).toString('hex');
const verificationCode=(requestId,digest)=>String(mac('verification-code',[requestId,digest]).readUInt32BE(0)%100000000).padStart(8,'0');
const verificationHash=(requestId,code)=>mac('verify',[requestId,code]).toString('hex');
const downloadToken=(requestId,digest)=>mac('download',[requestId,digest]).toString('base64url');
function secureEqual(a,b){if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&crypto.timingSafeEqual(x,y)}
function normalizePolicy(a){if(!a||typeof a.enabled!=='boolean'||!Number.isInteger(a.request_hours)||a.request_hours<1||a.request_hours>168||!Number.isInteger(a.link_minutes)||a.link_minutes<5||a.link_minutes>60)fail(400,'Política de relatório inválida.');return {enabled:a.enabled,request_hours:a.request_hours,link_minutes:a.link_minutes}}
async function read(req,limit=2048){let s='';for await(const c of req){s+=c;if(s.length>limit)fail(413,'Solicitação muito grande.')}try{return JSON.parse(s)}catch{fail(400,'Solicitação inválida.')}}
const allowAddr=digital.limiter(4096,120,60000),allowToken=digital.limiter(8192,12,60000);
function dailyLimit(){const n=Number(process.env.FLOW_REPORT_DAILY_LIMIT||25);return Number.isInteger(n)&&n>=1&&n<=30?n:25}
async function ticketScope(db,token){
 // A report request can be created/verified only by the holder of the valid individual QR.
 const q=await db.query(`SELECT t.journey_id,t.client_id,t.origin_unit_id,t.code,t.priority,t.created_at,p.protocol_code,p.completed_at,c.request_hours,c.link_minutes
 FROM flow_digital_tickets t JOIN flow_journey_protocols p ON p.journey_id=t.journey_id
 JOIN flow_journey_report_policies c ON c.unit_id=t.origin_unit_id
 WHERE t.token_hash=$1 AND t.revoked_at IS NULL AND t.expires_at>now() AND c.enabled AND EXISTS(SELECT 1 FROM flow_client_units u JOIN flow_clients cl ON cl.id=u.client_id WHERE u.id=t.origin_unit_id AND u.client_id=t.client_id AND u.active AND cl.active)
 AND p.completed_at+make_interval(hours=>c.request_hours)>now() FOR UPDATE OF t FOR SHARE OF c`,[digital.hash(token)]);
 if(!q.rowCount)fail(404,noRequest);return q.rows[0]
}
async function audit(db,t,action,requestId,extra={}){
 await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',[action,t.client_id,t.origin_unit_id,JSON.stringify({requestId,journeyId:t.journey_id,...extra})])
}
async function tx(pool,fn){const db=await pool.connect();try{await db.query('BEGIN');const r=await fn(db);await db.query('COMMIT');return r}catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}}
function checkInput(a){
 if(!a||!tokenPattern.test(String(a.ticketToken||''))||!uuid.test(String(a.requestId||'')))fail(404,noRequest);
 const email=mail.normalizeEmail(a.email);if(!email)fail(400,'Informe um endereço de e-mail válido.');
 return {email,requestId:a.requestId.toLowerCase(),ticketToken:a.ticketToken,digest:emailHash(email)}
}
async function start(a,pool,mailer){
 if(!mailer.ready())fail(503,'Envio de e-mail ainda não configurado. Procure a unidade.');
 const v=checkInput(a);
 const result=await tx(pool,async db=>{
  const t=await ticketScope(db,v.ticketToken);
  const existing=await db.query('SELECT * FROM flow_journey_report_requests WHERE id=$1 FOR UPDATE',[v.requestId]);
  if(existing.rowCount){
   const e=existing.rows[0];if(!same(e.journey_id,t.journey_id)||!secureEqual(e.email_hash,v.digest)||e.revoked_at||e.verified_at||new Date(e.verification_expires_at)<=new Date()||e.attempts>=5)fail(404,noRequest);
   return {expiresAt:e.verification_expires_at,alreadySent:!!e.verification_sent_at}
  }
  // Serialize the global rolling daily budget across tenants. A request reserves at most two emails.
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('anna-flow-report-budget-v1',0))");
  const counts=await db.query("SELECT count(*)::int AS total,count(*) FILTER(WHERE journey_id=$1)::int AS journey_count,count(*) FILTER(WHERE email_hash=$2)::int AS email_count FROM flow_journey_report_requests WHERE created_at>now()-interval '24 hours'",[t.journey_id,v.digest]);
  const c=counts.rows[0];if(c.total>=dailyLimit()||c.journey_count>=2||c.email_count>=3)fail(429,'Limite de solicitações atingido. Procure a unidade.');
  const code=verificationCode(v.requestId,v.digest);
  const q=await db.query('INSERT INTO flow_journey_report_requests(id,journey_id,email_hash,verification_hash,verification_expires_at) VALUES($1,$2,$3,$4,now()+interval \'10 minutes\') RETURNING verification_expires_at',[v.requestId,t.journey_id,v.digest,verificationHash(v.requestId,code)]);
  await audit(db,t,'journey_report_requested',v.requestId);
  return {expiresAt:q.rows[0].verification_expires_at,alreadySent:false}
 });
 if(!result.alreadySent){
  // The provider idempotency key makes retries safe if delivery acknowledgement is lost.
  await mailer.deliver('verification',{email:v.email,id:v.requestId,code:verificationCode(v.requestId,v.digest)});
  await pool.query('UPDATE flow_journey_report_requests SET verification_sent_at=COALESCE(verification_sent_at,now()) WHERE id=$1',[v.requestId])
 }
 return {verificationRequested:true,requestId:v.requestId,expiresAt:result.expiresAt}
}
async function verify(a,pool,mailer){
 if(!mailer.ready())fail(503,'Envio de e-mail ainda não configurado.');
 const v=checkInput(a),code=String(a.code||'');if(!/^\d{8}$/.test(code))fail(400,'Informe os oito dígitos do código.');
 const result=await tx(pool,async db=>{
  const t=await ticketScope(db,v.ticketToken);
  const q=await db.query('SELECT * FROM flow_journey_report_requests WHERE id=$1 FOR UPDATE',[v.requestId]);
  const e=q.rows[0];if(!e||!same(e.journey_id,t.journey_id)||!secureEqual(e.email_hash,v.digest)||e.revoked_at||!e.verification_sent_at)fail(404,noRequest);
  if(e.verified_at){
   if(new Date(e.download_expires_at)<=new Date()||!secureEqual(e.verification_hash,verificationHash(v.requestId,code)))fail(404,noRequest);
   const token=downloadToken(v.requestId,v.digest);if(!secureEqual(e.download_hash,digital.hash(token)))fail(404,noRequest);
   return {token,expiresAt:e.download_expires_at,alreadySent:!!e.report_sent_at}
  }
  if(e.attempts>=5||new Date(e.verification_expires_at)<=new Date())fail(404,noRequest);
  if(!secureEqual(e.verification_hash,verificationHash(v.requestId,code))){
   await db.query('UPDATE flow_journey_report_requests SET attempts=attempts+1 WHERE id=$1',[v.requestId]);
   await audit(db,t,'journey_report_verification_rejected',v.requestId);
   // Commit the failed attempt instead of rolling it back.
   return {invalid:true}
  }
  const token=downloadToken(v.requestId,v.digest);
  const out=await db.query('UPDATE flow_journey_report_requests SET verified_at=now(),download_hash=$2,download_expires_at=now()+make_interval(mins=>$3::integer) WHERE id=$1 RETURNING download_expires_at',[v.requestId,digital.hash(token),t.link_minutes]);
  await audit(db,t,'journey_report_verified',v.requestId);
  return {token,expiresAt:out.rows[0].download_expires_at,alreadySent:false}
 });
 if(result.invalid)fail(400,'Código incorreto. Confira a mensagem recebida.');
 if(!result.alreadySent){
  await mailer.deliver('report',{email:v.email,id:v.requestId,token:result.token});
  await pool.query('UPDATE flow_journey_report_requests SET report_sent_at=COALESCE(report_sent_at,now()) WHERE id=$1',[v.requestId])
 }
 return {reportRequested:true,expiresAt:result.expiresAt}
}
async function download(a,pool){
 if(!tokenPattern.test(String(a?.downloadToken||'')))fail(404,noRequest);
 return tx(pool,async db=>{
  const q=await db.query(`SELECT r.id,t.journey_id,t.client_id,t.origin_unit_id,t.code,t.priority,t.created_at,p.protocol_code,p.completed_at
 FROM flow_journey_report_requests r JOIN flow_digital_tickets t ON t.journey_id=r.journey_id
 JOIN flow_journey_protocols p ON p.journey_id=t.journey_id JOIN flow_journey_report_policies c ON c.unit_id=t.origin_unit_id
 WHERE r.download_hash=$1 AND r.verified_at IS NOT NULL AND r.report_sent_at IS NOT NULL AND r.revoked_at IS NULL AND r.download_expires_at>now()
 AND t.revoked_at IS NULL AND c.enabled AND EXISTS(SELECT 1 FROM flow_client_units u JOIN flow_clients cl ON cl.id=u.client_id WHERE u.id=t.origin_unit_id AND u.client_id=t.client_id AND u.active AND cl.active) AND p.completed_at+make_interval(hours=>c.request_hours)>now() FOR SHARE OF r,t,c`,[digital.hash(a.downloadToken)]);
  if(!q.rowCount)fail(404,noRequest);
  const t=q.rows[0],events=await db.query(digital.eventSQL.replace('LIMIT 101','LIMIT 2001'),[t.journey_id]);
  if(events.rows.length>2000)fail(409,'Jornada extensa. Solicite o relatório à unidade.');
  const projected=digital.project(t,events.rows);
  // No internal IDs, token hashes, email, reasons, financial or clinical details.
  const report={protocol:t.protocol_code,code:t.code,priority:t.priority,issuedAt:t.created_at,completedAt:t.completed_at,status:projected.status,timeline:projected.timeline};
  await audit(db,t,'journey_report_downloaded',t.id);
  return report
 })
}
async function publicEndpoint(req,res,{pool,send,mailer=mail}){
 try{
  if(req.method!=='POST')fail(405,'Use a página de relatório.');
  if(!allowAddr(req.socket?.remoteAddress||'unknown'))fail(429,'Muitas solicitações. Aguarde um minuto.');
  const a=await read(req),token=a?.action==='download'?a.downloadToken:a?.ticketToken;
  if(!tokenPattern.test(String(token||'')))fail(404,noRequest);
  if(!allowToken(digital.hash(token)))fail(429,'Muitas solicitações. Aguarde um minuto.');
  if(a.action==='request')return send(res,200,await start(a,pool,mailer));
  if(a.action==='verify')return send(res,200,await verify(a,pool,mailer));
  if(a.action==='download')return send(res,200,await download(a,pool));
  fail(400,'Ação inválida.');
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Não foi possível confirmar a solicitação. Tente novamente na mesma página.'})}
}
async function settings(req,res,{pool,send,mailer=mail}){
 try{
 const u=await auth.session(req,pool)||await auth.adminPageSession(req,pool);
 if(!u||u.role!=='admin')fail(403,'Administrador institucional necessário.');
 const unit=new URL(req.url,'http://localhost').searchParams.get('unit');
 if(!unit&&req.method==='GET'){
  const q=await pool.query('SELECT un.id,un.name FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id AND un.client_id=a.client_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND un.active AND c.active ORDER BY un.name',[u.id,u.client_id]);return send(res,200,{units:q.rows,mailReady:mailer.ready()})
 }
 if(!id(unit))fail(400,'Unidade inválida.');
 const scoped=async db=>db.query('SELECT 1 FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id AND un.client_id=a.client_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND a.unit_id=$3 AND un.active AND c.active',[u.id,u.client_id,unit]);
 if(!(await scoped(pool)).rowCount)fail(403,'Unidade não autorizada.');
 if(req.method==='GET'){
  const [p,q]=await Promise.all([pool.query('SELECT enabled,request_hours,link_minutes FROM flow_journey_report_policies WHERE unit_id=$1',[unit]),pool.query(`SELECT r.id,r.created_at,r.verification_expires_at,r.verification_sent_at,r.verified_at,r.download_expires_at,r.report_sent_at,p.protocol_code,t.code FROM flow_journey_report_requests r
 JOIN flow_digital_tickets t ON t.journey_id=r.journey_id JOIN flow_journey_protocols p ON p.journey_id=t.journey_id
 WHERE t.origin_unit_id=$1 AND t.client_id=$2 AND r.revoked_at IS NULL AND (r.verification_expires_at>now() OR r.download_expires_at>now()) ORDER BY r.created_at DESC LIMIT 100`,[unit,u.client_id])]);
  return send(res,200,{policy:p.rows[0]||defaults,requests:q.rows,mailReady:mailer.ready()})
 }
 if(req.method!=='POST')fail(405,'Método inválido.');
 const a=await read(req);
 const result=await tx(pool,async db=>{
  if(!(await scoped(db)).rowCount)fail(403,'Unidade não autorizada.');
  if(a?.action==='policy'){
   const p=normalizePolicy(a);if(p.enabled&&!mailer.ready())fail(409,'Configure o provedor de e-mail no servidor primeiro.');
   await db.query('INSERT INTO flow_journey_report_policies(unit_id,enabled,request_hours,link_minutes) VALUES($1,$2,$3,$4) ON CONFLICT(unit_id) DO UPDATE SET enabled=EXCLUDED.enabled,request_hours=EXCLUDED.request_hours,link_minutes=EXCLUDED.link_minutes,updated_at=now()',[unit,p.enabled,p.request_hours,p.link_minutes]);
   if(!p.enabled)await db.query('UPDATE flow_journey_report_requests r SET revoked_at=now() FROM flow_digital_tickets t WHERE t.journey_id=r.journey_id AND t.origin_unit_id=$1 AND t.client_id=$2 AND r.revoked_at IS NULL AND (r.verification_expires_at>now() OR r.download_expires_at>now())',[unit,u.client_id]);
   await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['journey_report_policy',u.client_id,unit,JSON.stringify({actorId:u.id,...p})]);
   return {policy:p}
  }
  if(a?.action!=='revoke'||!uuid.test(String(a.requestId||'')))fail(400,'Ação inválida.');
  const q=await db.query('UPDATE flow_journey_report_requests r SET revoked_at=now() FROM flow_digital_tickets t WHERE t.journey_id=r.journey_id AND t.origin_unit_id=$1 AND t.client_id=$2 AND r.id=$3 AND r.revoked_at IS NULL RETURNING r.journey_id',[unit,u.client_id,a.requestId]);
  if(!q.rowCount)fail(404,noRequest);
  await audit(db,{client_id:u.client_id,origin_unit_id:unit,journey_id:q.rows[0].journey_id},'journey_report_revoked',a.requestId,{actorId:u.id});return {revoked:true}
 });
 return send(res,200,result)
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Configuração de relatório indisponível.'})}
}
module.exports={publicEndpoint,settings,normalizePolicy,emailHash,verificationCode,verificationHash,downloadToken};
