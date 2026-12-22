'use strict';
const crypto=require('node:crypto'),auth=require('./auth-api'),digital=require('./digital-ticket-api'),tenant=require('./tenant-api'),journey=require('./journey-events'),coverage=require('./coverage-api'),reception=require('./reception-api');
const pattern=/^[A-Za-z0-9_-]{43}$/,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,hash=digital.hash;
const unavailable='Agenda ou agendamento indisponível. Procure a recepção.';
const fail=(status,message)=>{throw Object.assign(Error(message),{status})},same=(a,b)=>String(a)===String(b),id=v=>/^\d+$/.test(String(v??''))&&Number.isSafeInteger(Number(v))&&Number(v)>0;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const defaults=Object.freeze({enabled:false,public_booking:false,public_checkin:false,duration_minutes:15,capacity:1,early_minutes:15,late_minutes:10,instructions:'',checklist:''});
function normalizePolicy(a){
 if(!a||['enabled','public_booking','public_checkin'].some(k=>typeof a[k]!=='boolean')||a.public_booking&&!a.enabled||!int(a.duration_minutes,5,120)||!int(a.capacity,1,100)||!int(a.early_minutes,0,120)||!int(a.late_minutes,0,120)||typeof a.instructions!=='string'||a.instructions.length>1600||typeof a.checklist!=='string'||a.checklist.length>1000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(a.instructions+a.checklist))fail(400,'Política de agenda inválida.');
 return Object.fromEntries(Object.keys(defaults).map(k=>[k,a[k]]))
}
function eligible(p){return p.name_mode!=='required'&&p.document_mode!=='required'}
function checkWindow(slot,now=new Date()){
 const start=new Date(slot.starts_at).getTime(),t=Number(now);
 if(t<start-Number(slot.early_minutes)*60000)return 'early';
 if(t>start+Number(slot.late_minutes)*60000)return 'late';
 return 'open'
}
function isAvailable(slot,used,now=new Date()){return slot.active===true&&new Date(slot.starts_at)>now&&Number(used)<Number(slot.capacity)}
function tokenForTicket(bookingHash,secret=process.env.FLOW_ADMIN_TOKEN){if(typeof secret!=='string'||secret.length<24)fail(503,'Emissão indisponível.');return crypto.createHmac('sha256',secret).update(JSON.stringify(['flow-appointment-ticket-v1',bookingHash])).digest('base64url')}
function deviceHash(service,t){return hash(JSON.stringify(['appointment-device-v1',String(service),t]))}
async function read(req){let s='';for await(const c of req){s+=c;if(s.length>6000)fail(413,'Solicitação muito grande.')}try{return JSON.parse(s)}catch{fail(400,'JSON inválido.')}}
const keyList=Object.keys(defaults).join(',');
async function policy(db,service,lock=false){return (await db.query('SELECT '+keyList+' FROM flow_appointment_policies WHERE service_id=$1'+(lock?' FOR UPDATE':''),[service])).rows[0]||defaults}
const serviceQuery="SELECT s.id,s.unit_id,s.client_id,s.name AS service_name,s.priority_enabled,u.name AS unit_name,c.name AS institution_name FROM flow_client_services s JOIN flow_client_units u ON u.id=s.unit_id AND u.client_id=s.client_id JOIN flow_clients c ON c.id=s.client_id WHERE s.id=$1 AND s.active AND u.active AND c.active";
async function scope(db,service){const q=await db.query(serviceQuery,[service]);if(!q.rowCount)fail(404,unavailable);return q.rows[0]}
async function timezone(db,unit){const q=await db.query('SELECT state FROM flow_client_runtime WHERE unit_id=$1',[unit]);const z=q.rows[0]?.state?.ticketSettings?.timezone;return tenant.timezones.includes(z)?z:'America/Fortaleza'}
async function grant(db,t,lock=false){
 if(typeof t!=='string'||!pattern.test(t))fail(404,unavailable);
 const first=(await db.query("SELECT l.service_id FROM flow_appointment_links l JOIN flow_client_services s ON s.id=l.service_id WHERE l.token_hash=$1 AND flow_feature_allowed(s.unit_id,'appointments')",[hash(t)])).rows[0];if(!first)fail(404,unavailable);
 const p=await policy(db,first.service_id,lock),s=await scope(db,first.service_id);
 if(!p.enabled||!p.public_booking||!eligible(await reception.policy(db,s.id)))fail(404,unavailable);
 const r=await db.query('SELECT 1 FROM flow_appointment_links WHERE service_id=$1 AND token_hash=$2 AND revoked_at IS NULL AND expires_at>now()',[s.id,hash(t)]);if(!r.rowCount)fail(404,unavailable);
 return {s,p}
}
const bookingFields='a.id,a.unit_id,a.service_id,a.slot_id,a.status,a.booking_hash,a.return_from_journey_id,a.journey_id,a.ticket_code,sl.starts_at,sl.ends_at,sl.early_minutes,sl.late_minutes';
async function lookup(db,digest,lock=false){return (await db.query('SELECT '+bookingFields+' FROM flow_appointments a JOIN flow_appointment_slots sl ON sl.id=a.slot_id WHERE a.booking_hash=$1'+(lock?' FOR UPDATE OF a':''),[digest])).rows[0]}
async function byId(db,booking,unit,service,lock=false){return (await db.query('SELECT '+bookingFields+' FROM flow_appointments a JOIN flow_appointment_slots sl ON sl.id=a.slot_id WHERE a.id=$1 AND a.unit_id=$2 AND a.service_id=$3'+(lock?' FOR UPDATE OF a':''),[booking,unit,service])).rows[0]}
async function slots(db,service,admin=false){
 const q=await db.query(`SELECT sl.id,sl.starts_at,sl.ends_at,sl.capacity,sl.active,sl.early_minutes,sl.late_minutes,count(a.id) FILTER(WHERE a.status IN ('reserved','checked_in'))::int AS occupied FROM flow_appointment_slots sl LEFT JOIN flow_appointments a ON a.slot_id=sl.id WHERE sl.service_id=$1 AND sl.starts_at>=now()-interval '${admin?'2 days':'0 days'}' AND sl.starts_at<now()+interval '60 days' ${admin?'':'AND sl.active'} GROUP BY sl.id ORDER BY sl.starts_at LIMIT 200`,[service]);
 return admin?q.rows:q.rows.filter(x=>isAvailable(x,x.occupied)).map(x=>({id:x.id,startsAt:x.starts_at,endsAt:x.ends_at,remaining:Number(x.capacity)-Number(x.occupied)}))
}
async function lockSlot(db,slot,service){
 if(!id(slot))fail(400,'Horário inválido.');
 const q=await db.query('SELECT * FROM flow_appointment_slots WHERE id=$1 AND service_id=$2 FOR UPDATE',[slot,service]);
 if(!q.rowCount)fail(404,'Horário não encontrado.');
 return q.rows[0]
}
async function requireCapacity(db,slot){const q=await db.query("SELECT count(*)::int AS occupied FROM flow_appointments WHERE slot_id=$1 AND status IN ('reserved','checked_in')",[slot.id]);if(!isAvailable(slot,q.rows[0].occupied))fail(409,'Horário indisponível ou lotado. Selecione outro.')}
async function log(db,s,a,event,user,previous=null){await db.query('INSERT INTO flow_appointment_events(appointment_id,kind,previous_slot_id,slot_id,actor_user_id) VALUES($1,$2,$3,$4,$5)',[a.id,event,previous,a.slot_id,user?.id||null]);await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['appointment_'+event,s.client_id,s.unit_id,JSON.stringify({appointmentId:a.id,serviceId:s.id,actorId:user?.id||null})])}
async function receipt(db,a,s,p){
 const rt=(await db.query('SELECT state FROM flow_client_runtime WHERE unit_id=$1',[a.unit_id])).rows[0]?.state||{};
 let digitalTicket=null;
 if(a.status==='checked_in'&&a.journey_id){const t=(await db.query('SELECT token_hash,expires_at,revoked_at FROM flow_digital_tickets WHERE journey_id=$1',[a.journey_id])).rows[0];if(t&&!t.revoked_at&&new Date(t.expires_at)>new Date()){const token=tokenForTicket(a.booking_hash);if(hash(token)===t.token_hash)digitalTicket={token,expiresAt:t.expires_at}}}
 return {reference:String(a.id).slice(0,8).toUpperCase(),status:a.status,startsAt:a.starts_at,endsAt:a.ends_at,institution:s.institution_name,unit:s.unit_name,service:s.service_name,timezone:tenant.timezones.includes(rt.ticketSettings?.timezone)?rt.ticketSettings.timezone:'America/Fortaleza',window:checkWindow(a),canCheckin:p.public_checkin&&a.status==='reserved'&&checkWindow(a)==='open',canReschedule:p.enabled&&a.status==='reserved'&&new Date(a.starts_at)>new Date(),canCancel:a.status==='reserved'&&checkWindow(a)!=='late',instructions:p.instructions,checklist:p.checklist,priorityEnabled:s.priority_enabled===true,coverage:coverage.normalized(rt.coverageOptions),ticketCode:a.ticket_code||null,digitalTicket}
}
async function reserve(db,s,p,a,user,returnJourney=null){
 if(!p.enabled||!eligible(await reception.policy(db,s.id)))fail(409,'Serviço indisponível para agendamento sem identificação.');
 if(typeof a.bookingToken!=='string'||!pattern.test(a.bookingToken))fail(400,'Código de reserva inválido.');
 const h=hash(a.bookingToken),existing=await lookup(db,h,true);
 if(existing){if(!same(existing.service_id,s.id))fail(409,'Solicitação já registrada.');return existing}
 const slot=await lockSlot(db,a.slotId,s.id);await requireCapacity(db,slot);
 let device=null;if(!user){if(typeof a.deviceId!=='string'||!pattern.test(a.deviceId))fail(400,'Identificador do navegador inválido.');device=deviceHash(s.id,a.deviceId);const dup=await db.query("SELECT 1 FROM flow_appointments a JOIN flow_appointment_slots sl ON sl.id=a.slot_id WHERE a.service_id=$1 AND a.device_hash=$2 AND a.status='reserved' AND sl.starts_at+make_interval(mins=>sl.late_minutes)>now() LIMIT 1",[s.id,device]);if(dup.rowCount)fail(409,'Já há uma reserva ativa neste navegador. Recupere seu link ou procure a recepção.')}
 const q=await db.query('INSERT INTO flow_appointments(unit_id,service_id,slot_id,booking_hash,device_hash,return_from_journey_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[s.unit_id,s.id,slot.id,h,device,returnJourney]);
 const row={...q.rows[0],starts_at:slot.starts_at,ends_at:slot.ends_at,early_minutes:slot.early_minutes,late_minutes:slot.late_minutes};await log(db,s,row,'reserve',user);return row
}
async function changeBooking(db,a,s,p,action,input,user){
 if(action==='cancel'){
  if(a.status==='cancelled')return a;if(a.status!=='reserved'||!user&&checkWindow(a)==='late')fail(409,'Reserva não pode ser cancelada.');
  await db.query("UPDATE flow_appointments SET status='cancelled',updated_at=now() WHERE id=$1",[a.id]);a.status='cancelled';await log(db,s,a,'cancel',user);return a
 }
 if(action==='no_show'){
  if(!user||a.status!=='reserved'||checkWindow(a)!=='late')fail(409,'Falta somente após o limite de atraso e com funcionário autorizado.');
  await db.query("UPDATE flow_appointments SET status='no_show',updated_at=now() WHERE id=$1",[a.id]);a.status='no_show';await log(db,s,a,'no_show',user);return a
 }
 if(action==='reschedule'){
  if(!p.enabled||a.status!=='reserved'||new Date(a.starts_at)<=new Date())fail(409,'Reagendamento somente antes do horário reservado.');
  if(same(a.slot_id,input.slotId))return a;
  const slot=await lockSlot(db,input.slotId,s.id);await requireCapacity(db,slot);
  const previous=a.slot_id;await db.query('UPDATE flow_appointments SET slot_id=$2,updated_at=now() WHERE id=$1',[a.id,slot.id]);
  a={...a,slot_id:slot.id,starts_at:slot.starts_at,ends_at:slot.ends_at,early_minutes:slot.early_minutes,late_minutes:slot.late_minutes};await log(db,s,a,'reschedule',user,previous);return a
 }
 if(action!=='checkin')fail(400,'Ação inválida.');
 if(a.status==='checked_in')return a;
 if(a.status!=='reserved')fail(409,'Reserva não está ativa.');
 if(!user&&(!p.public_checkin||input.present!==true))fail(403,'Check-in presencial pela recepção ou confirmação de presença necessária.');
 const win=checkWindow(a);if(win!=='open')fail(409,win==='early'?'Check-in ainda não disponível. Aguarde o horário.':'Tolerância de atraso encerrada. Procure a recepção.');
 if(!eligible(await reception.policy(db,s.id)))fail(409,'Serviço passou a exigir identificação. Procure a recepção.');
 const priority=input.priority||'normal';if(!['normal','preferencial'].includes(priority)||priority==='preferencial'&&!s.priority_enabled)fail(400,'Prioridade indisponível.');
 await db.query('INSERT INTO flow_client_runtime(unit_id) VALUES($1) ON CONFLICT DO NOTHING',[s.unit_id]);
 const rt=(await db.query('SELECT revision,state FROM flow_client_runtime WHERE unit_id=$1 FOR UPDATE',[s.unit_id])).rows[0],state=tenant.migrate(rt.state);if(!Array.isArray(state.noShows))state.noShows=[];
 // Agendados entram na fila normal/preferencial existente somente no check-in; não passam à frente.
 const issued=await tenant.issueTicket(db,{state,unit:s.unit_id,scope:{id:s.unit_id,client_id:s.client_id,name:s.unit_name,institution_name:s.institution_name},services:[{id:s.id,name:s.service_name}],user,a:{serviceId:Number(s.id),priority,paymentType:input.paymentType,providerName:input.providerName},digitalToken:tokenForTicket(a.booking_hash)});
 await journey.record(db,{id:s.unit_id,client_id:s.client_id},'issue',issued.eventTicket,issued.result,user);
 await db.query('UPDATE flow_client_runtime SET state=$2::jsonb,revision=revision+1,updated_at=now() WHERE unit_id=$1',[s.unit_id,JSON.stringify(state)]);
 await db.query("UPDATE flow_appointments SET status='checked_in',journey_id=$2,ticket_code=$3,updated_at=now() WHERE id=$1",[a.id,issued.eventTicket.journeyId,issued.result.code]);
 a={...a,status:'checked_in',journey_id:issued.eventTicket.journeyId,ticket_code:issued.result.code};await log(db,s,a,'checkin',user);return a
}
const addr=digital.limiter(4096,800,60000),tokenLimit=digital.limiter(8192,35,60000);
async function publicEndpoint(req,res,{pool,send}){
 try{
  if(req.method!=='POST')fail(405,'Use a página de agendamento.');
  if(!addr(req.socket?.remoteAddress||'unknown'))fail(429,'Aguarde um minuto.');
  const a=await read(req);if(!a||typeof a.token!=='string'||!pattern.test(a.token)||!tokenLimit(hash(a.token)))fail(404,unavailable);
  const db=await pool.connect();
  try{
   const readonly=['catalog','status'].includes(a.action);await db.query(readonly?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN');
   let result;
   if(['catalog','reserve'].includes(a.action)){
    const {s,p}=await grant(db,a.token,!readonly);
    if(a.action==='catalog')result={institution:s.institution_name,unit:s.unit_name,service:s.service_name,timezone:await timezone(db,s.unit_id),instructions:p.instructions,checklist:p.checklist,slots:await slots(db,s.id)};
    else result=await receipt(db,await reserve(db,s,p,a,null),s,p);
   }else if(['status','cancel','reschedule','checkin'].includes(a.action)){
    let b=await lookup(db,hash(a.token));if(!b||+new Date(b.ends_at)+48*3600000<=Date.now())fail(404,unavailable);
    const s=await scope(db,b.service_id),p=await policy(db,b.service_id,!readonly);
    if(!readonly){b=await lookup(db,hash(a.token),true);if(!b||+new Date(b.ends_at)+48*3600000<=Date.now())fail(404,unavailable)}
    const r=await receipt(db,readonly?b:await changeBooking(db,b,s,p,a.action,a,null),s,p);
    result={...r,slots:r.canReschedule?await slots(db,s.id):[]};
   }else fail(400,'Ação inválida.');
   await db.query('COMMIT');return send(res,200,result)
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||(['23505','P0001'].includes(e.code)?409:503),{error:e.status?e.message:['23505','P0001'].includes(e.code)?'Reserva, retorno ou horário indisponível.':'Agendamento temporariamente indisponível.'})}
}
const scopeSQL='SELECT u.id,u.name FROM flow_user_units a JOIN flow_client_units u ON u.id=a.unit_id AND u.client_id=a.client_id JOIN flow_clients c ON c.id=u.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND u.active AND c.active';
async function returnJourney(db,protocol,s){
 if(!protocol)return null;if(!/^FL-[A-F0-9]{20}$/.test(protocol))fail(400,'Informe o protocolo administrativo do atendimento anterior.');
 const q=await db.query("SELECT t.journey_id FROM flow_journey_protocols p JOIN flow_digital_tickets t ON t.journey_id=p.journey_id WHERE p.protocol_code=$1 AND t.origin_unit_id=$2 AND t.client_id=$3 AND EXISTS(SELECT 1 FROM flow_journey_events e WHERE e.journey_id=t.journey_id AND e.kind='finish' AND e.unit_id=$2 AND e.service_id=$4)",[protocol,s.unit_id,s.client_id,s.id]);
 if(!q.rowCount)fail(404,'Protocolo de retorno não encontrado neste serviço.');return q.rows[0].journey_id
}
async function staff(req,res,{pool,send}){
 try{
  const user=await auth.session(req,pool)||await auth.adminPageSession(req,pool);if(!user||!['admin','atendente'].includes(user.role))fail(403,'Funcionário autorizado necessário.');
  const url=new URL(req.url,'http://localhost'),unit=url.searchParams.get('unit'),service=url.searchParams.get('service');
  if(!unit&&req.method==='GET')return send(res,200,{role:user.role,units:(await pool.query(scopeSQL+' ORDER BY u.name',[user.id,user.client_id])).rows});
  if(!id(unit))fail(400,'Unidade inválida.');
  const allowed=async db=>(await db.query(scopeSQL+' AND u.id=$3',[user.id,user.client_id,unit])).rowCount;
  if(!await allowed(pool))fail(403,'Unidade não autorizada.');
  if(req.method==='GET'&&!service)return send(res,200,{role:user.role,services:(await pool.query("SELECT s.id,s.name,COALESCE(r.name_mode,'off') AS name_mode,COALESCE(r.document_mode,'off') AS document_mode FROM flow_client_services s LEFT JOIN flow_reception_policies r ON r.service_id=s.id WHERE s.unit_id=$1 AND s.client_id=$2 AND s.active ORDER BY s.name",[unit,user.client_id])).rows});
  if(!id(service))fail(400,'Serviço inválido.');
  const s=await scope(pool,service);if(!same(s.unit_id,unit)||!same(s.client_id,user.client_id))fail(403,'Serviço não autorizado.');
  if(req.method==='GET'){
   const p=await policy(pool,service);const b=await pool.query(`SELECT a.id,a.slot_id,a.status,a.return_from_journey_id IS NOT NULL AS is_return,a.ticket_code,sl.starts_at,sl.late_minutes FROM flow_appointments a JOIN flow_appointment_slots sl ON sl.id=a.slot_id WHERE a.service_id=$1 AND a.unit_id=$2 AND sl.starts_at>=now()-interval '2 days' AND sl.starts_at<now()+interval '60 days' ORDER BY sl.starts_at,a.created_at LIMIT 300`,[service,unit]);
   const link=(await pool.query('SELECT expires_at FROM flow_appointment_links WHERE service_id=$1 AND revoked_at IS NULL AND expires_at>now()',[service])).rows[0];
   const rt=(await pool.query('SELECT state FROM flow_client_runtime WHERE unit_id=$1',[unit])).rows[0]?.state||{};
   return send(res,200,{role:user.role,policy:p,timezone:await timezone(pool,unit),eligible:eligible(await reception.policy(pool,service)),slots:await slots(pool,service,true),appointments:b.rows,linkExpiresAt:link?.expires_at||null,priorityEnabled:s.priority_enabled===true,coverage:coverage.normalized(rt.coverageOptions)})
  }
  if(req.method!=='POST')fail(405,'Método inválido.');
  const a=await read(req),db=await pool.connect();try{
   await db.query('BEGIN');if(!await allowed(db))fail(403,'Unidade não autorizada.');
   const current=await scope(db,service);if(!same(current.unit_id,unit)||!same(current.client_id,user.client_id))fail(403,'Serviço não autorizado.');
   await db.query('INSERT INTO flow_appointment_policies(service_id,unit_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[service,unit]);
   let p=await policy(db,service,true),result,admin=['policy','create_slots','close_slot','open_slot','generate_link','revoke_link'].includes(a.action);
   if(admin&&user.role!=='admin')fail(403,'Administrador institucional necessário.');
   if(a.action==='policy'){
    p=normalizePolicy(a);if(p.enabled&&!eligible(await reception.policy(db,service)))fail(409,'Serviço exige identificação. A agenda desta versão é apenas para serviços dispensados de identificação obrigatória.');
    await db.query('UPDATE flow_appointment_policies SET '+Object.keys(defaults).map((k,i)=>k+'=$'+(i+2)).join(',')+',updated_at=now() WHERE service_id=$1',[service,...Object.keys(defaults).map(k=>p[k])]);
    if(!p.public_booking)await db.query('UPDATE flow_appointment_links SET revoked_at=now() WHERE service_id=$1 AND revoked_at IS NULL',[service]);result={policy:p}
   }else if(a.action==='create_slots'){
    if(!p.enabled||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.startLocal||'')||!int(a.count,1,48))fail(400,'Habilite a agenda e informe início e quantidade válidos.');
    const zone=await timezone(db,unit),converted=(await db.query('SELECT $1::timestamp AT TIME ZONE $2 AS start_at',[a.startLocal,zone])).rows[0].start_at,start=new Date(converted),now=new Date();
    if(!Number.isFinite(+start)||start<=now||+start+a.count*p.duration_minutes*60000>+now+60*86400000)fail(400,'Horários devem estar nos próximos 60 dias.');
    for(let i=0;i<a.count;i++){
     const startAt=new Date(+start+i*p.duration_minutes*60000),endAt=new Date(+startAt+p.duration_minutes*60000);
     const clash=await db.query('SELECT 1 FROM flow_appointment_slots WHERE service_id=$1 AND active AND starts_at<$3 AND ends_at>$2 LIMIT 1',[service,startAt,endAt]);if(clash.rowCount)fail(409,'Há sobreposição de horários. Nenhum novo horário foi criado.');
     await db.query('INSERT INTO flow_appointment_slots(unit_id,service_id,starts_at,ends_at,capacity,early_minutes,late_minutes) VALUES($1,$2,$3,$4,$5,$6,$7)',[unit,service,startAt,endAt,p.capacity,p.early_minutes,p.late_minutes]);
    }result={created:a.count}
   }else if(a.action==='close_slot'){
    const slot=await lockSlot(db,a.slotId,service);const q=await db.query("SELECT 1 FROM flow_appointments WHERE slot_id=$1 AND status='reserved' LIMIT 1",[slot.id]);if(q.rowCount)fail(409,'Existem reservas ativas. Trate-as antes de fechar o horário.');
    await db.query('UPDATE flow_appointment_slots SET active=false WHERE id=$1',[slot.id]);result={closed:true}
   }else if(a.action==='open_slot'){
    const slot=await lockSlot(db,a.slotId,service);if(!p.enabled||new Date(slot.starts_at)<=new Date())fail(409,'Horário não pode ser reaberto.');const overlap=await db.query('SELECT 1 FROM flow_appointment_slots WHERE service_id=$1 AND active AND id<>$4 AND starts_at<$3 AND ends_at>$2 LIMIT 1',[service,slot.starts_at,slot.ends_at,slot.id]);if(overlap.rowCount)fail(409,'Há outro horário ativo sobreposto.');await db.query('UPDATE flow_appointment_slots SET active=true WHERE id=$1',[slot.id]);result={opened:true}
   }else if(a.action==='generate_link'){
    if(!p.enabled||!p.public_booking)fail(409,'Habilite reservas públicas primeiro.');const token=crypto.randomBytes(32).toString('base64url');
    const q=await db.query("INSERT INTO flow_appointment_links(service_id,token_hash,expires_at) VALUES($1,$2,now()+interval '30 days') ON CONFLICT(service_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,expires_at=EXCLUDED.expires_at,created_at=now(),revoked_at=NULL RETURNING expires_at",[service,hash(token)]);result={token,expiresAt:q.rows[0].expires_at}
   }else if(a.action==='revoke_link'){await db.query('UPDATE flow_appointment_links SET revoked_at=now() WHERE service_id=$1 AND revoked_at IS NULL',[service]);result={revoked:true}
   }else if(a.action==='reserve'){const ret=await returnJourney(db,String(a.returnProtocol||'').trim().toUpperCase(),s);result=await receipt(db,await reserve(db,s,p,a,user,ret),s,p)
   }else if(['checkin','cancel','reschedule','no_show'].includes(a.action)){
    if(typeof a.appointmentId!=='string'||!uuid.test(a.appointmentId))fail(400,'Selecione uma reserva.');
    const b=await byId(db,a.appointmentId,unit,service,true);if(!b)fail(404,'Reserva não encontrada nesta unidade.');result=await receipt(db,await changeBooking(db,b,s,p,a.action,a,user),s,p)
   }else fail(400,'Ação inválida.');
   if(admin)await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['appointment_'+a.action,user.client_id,unit,JSON.stringify({actorId:user.id,serviceId:service})]);
   await db.query('COMMIT');return send(res,200,result)
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||(['23505','P0001'].includes(e.code)?409:503),{error:e.status?e.message:['23505','P0001'].includes(e.code)?'Horário lotado, fechado ou retorno já cadastrado.':'Operação de agenda indisponível.'})}
}
module.exports={publicEndpoint,staff,defaults,normalizePolicy,eligible,checkWindow,isAvailable,tokenForTicket,deviceHash,reserve,changeBooking};
