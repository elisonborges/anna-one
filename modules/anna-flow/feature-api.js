'use strict';
const crypto=require('node:crypto'),auth=require('./auth-api'),central=require('./central-auth'),license=require('./license-api');
const definitions=Object.freeze([
 ['centers','Centrais e encaminhamentos','/admin.html'],
 ['shared_desks','Guichês físicos compartilhados','/admin.html'],
 ['reception','Recepção e identificação','/reception-settings.html'],
 ['digital_ticket','Senha digital individual','/digital-ticket-settings.html'],
 ['web_entry','QR de entrada e emissão web','/queue-entry-settings.html'],
 ['reports','Protocolo e relatórios por e-mail','/journey-report-settings.html'],
 ['experience','Experiência digital e acompanhante','/journey-experience-settings.html'],
 ['appointments','Agenda, reservas e check-in','/appointment-staff.html'],
 ['workflows','Fluxos versionados e operação','/workflow-settings.html'],
 ['supervision','Supervisão e alertas','/supervision.html'],
 ['contingency','Contingência e recuperação','/contingency-admin.html'],
 ['integrations','APIs de integração externas','/features.html']
].map(([key,name,href])=>Object.freeze({key,name,href,defaultAllowed:key!=='integrations'})));
const keys=new Set(definitions.map(x=>x.key)),same=(a,b)=>String(a)===String(b),id=x=>/^\d+$/.test(String(x??''))&&Number.isSafeInteger(Number(x))&&Number(x)>0;
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const credentialPattern=/^fi_[a-f0-9]{64}$/;
const uuid=x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x||''));
function normalize(a){
 if(!keys.has(a?.feature)||typeof a.allowed!=='boolean'||!(a.unitIds===null||Array.isArray(a.unitIds)&&a.unitIds.length<=500&&a.unitIds.every(id))||!Number.isSafeInteger(a.revision)||a.revision<0)fail(400,'Disponibilização inválida.');
 return {feature:a.feature,allowed:a.allowed,unitIds:a.unitIds===null?null:[...new Set(a.unitIds.map(Number))].sort((x,y)=>x-y),revision:a.revision};
}
function effective(feature,row,unit){return keys.has(feature)&&(row?row.allowed===true&&(row.unit_ids===null||row.unit_ids.map(String).includes(String(unit))):feature!=='integrations')}
async function read(req){let raw='';for await(const c of req){raw+=c;if(raw.length>20000)fail(413,'Dados excessivos.')}try{return JSON.parse(raw)}catch{fail(400,'JSON inválido.')}}
async function tx(pool,fn){const db=await pool.connect();try{await db.query('BEGIN');const x=await fn(db);await db.query('COMMIT');return x}catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}}
async function actor(req,pool){
 const u=await auth.session(req,pool)||await auth.adminPageSession(req,pool);
 if(u){if(u.role!=='admin')fail(403,'Administrador necessário.');return {master:false,clientId:u.client_id,id:u.id,ref:'user:'+u.id}}
 const m=await central.session(req,pool);if(!m)fail(403,'Administrador ou Master necessário.');return {master:true,ref:'master:'+m.id}
}
async function scope(db,a,url){
 const c=url.searchParams.get('client'),u=url.searchParams.get('unit');
 if(c&&!id(c)||u&&!id(u))fail(400,'Filtro inválido.');
 if(!a.master&&c&&!same(c,a.clientId))fail(403,'Outra instituição.');
 const client=a.master?c:a.clientId;
 if(!client)return {clients:(await db.query('SELECT id,name FROM flow_clients WHERE active ORDER BY name')).rows,units:[],client:null,unit:null};
 if(!(await db.query('SELECT id FROM flow_clients WHERE id=$1 AND active',[client])).rowCount)fail(403,'Instituição inativa ou inexistente.');
 const rows=a.master?(await db.query('SELECT id,name FROM flow_client_units WHERE client_id=$1 AND active ORDER BY name',[client])).rows:(await db.query('SELECT un.id,un.name FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id AND un.client_id=a.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND un.active ORDER BY un.name',[a.id,client])).rows;
 if(u&&!rows.some(x=>same(x.id,u)))fail(403,'Unidade não autorizada.');
 return {client,unit:u,units:rows,clients:a.master?(await db.query('SELECT id,name FROM flow_clients WHERE active ORDER BY name')).rows:[]}
}
async function audit(db,a,s,action,details){await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['feature_'+action,s.client,s.unit||null,JSON.stringify({actor:a.ref,...details})])}
async function available(db,unit,key){return (await db.query('SELECT flow_feature_allowed($1,$2) AS allowed',[unit,key])).rows[0]?.allowed===true}
const activitySQL=`SELECT
 EXISTS(SELECT 1 FROM flow_organ_units WHERE unit_id=$1 AND active) AS centers,
 EXISTS(SELECT 1 FROM flow_shared_desk_members m JOIN flow_client_destinations d ON d.id=m.destination_id WHERE d.unit_id=$1 AND m.active) AS shared_desks,
 EXISTS(SELECT 1 FROM flow_reception_policies p JOIN flow_client_services s ON s.id=p.service_id WHERE s.unit_id=$1 AND s.active AND (p.name_mode<>'off' OR p.triage_enabled)) AS reception,
 EXISTS(SELECT 1 FROM flow_digital_ticket_policies WHERE unit_id=$1 AND enabled) AS digital_ticket,
 EXISTS(SELECT 1 FROM flow_web_entry_policies WHERE unit_id=$1 AND enabled) AS web_entry,
 EXISTS(SELECT 1 FROM flow_journey_report_policies WHERE unit_id=$1 AND enabled) AS reports,
 EXISTS(SELECT 1 FROM flow_experience_policies WHERE unit_id=$1 AND (alerts OR estimates OR survey OR companion OR cancel_waiting OR more_time)) AS experience,
 EXISTS(SELECT 1 FROM flow_appointment_policies WHERE unit_id=$1 AND enabled) AS appointments,
 EXISTS(SELECT 1 FROM flow_workflow_active WHERE unit_id=$1 AND enabled) AS workflows,
 EXISTS(SELECT 1 FROM flow_supervision_policies WHERE unit_id=$1 AND enabled) AS supervision,
 EXISTS(SELECT 1 FROM flow_contingency_policies WHERE unit_id=$1 AND enabled) AS contingency,
 EXISTS(SELECT 1 FROM flow_integration_credentials WHERE unit_id=$1 AND revoked_at IS NULL AND expires_at>now()) AS integrations`;
async function dashboard(db,a,s){
 if(!s.client)return {...s,actor:a.master?'master':'institution',definitions};
 const ent=(await db.query('SELECT feature,allowed,unit_ids,revision,updated_at FROM flow_feature_entitlements WHERE client_id=$1',[s.client])).rows;
 const matrix=definitions.map(f=>{const p=ent.find(x=>x.feature===f.key);return {key:f.key,allowed:p?p.allowed:f.defaultAllowed,unit_ids:a.master?(p?.unit_ids??null):undefined,revision:p?Number(p.revision):0,available:s.unit?effective(f.key,p,s.unit):null,availableUnits:s.units.filter(u=>effective(f.key,p,u.id)).length}});
 let configured={},tokens=[];
 if(s.unit){configured=(await db.query(activitySQL,[s.unit])).rows[0]||{};tokens=(await db.query('SELECT id,label,created_at,expires_at,revoked_at FROM flow_integration_credentials WHERE unit_id=$1 ORDER BY created_at DESC LIMIT 100',[s.unit])).rows}
 const l=(await db.query('SELECT status,plan,starts_at,expires_at,max_units,max_devices,max_users,revision FROM flow_licenses WHERE client_id=$1',[s.client])).rows[0];
 const control=(await db.query('SELECT enforce_admissions,revision FROM flow_commercial_controls WHERE client_id=$1',[s.client])).rows[0];
 const usage=(await db.query('SELECT (SELECT count(*) FROM flow_client_units WHERE client_id=$1 AND active)::int AS units,(SELECT count(*) FROM flow_devices WHERE client_id=$1 AND active AND revoked_at IS NULL)::int AS devices,(SELECT count(*) FROM flow_users WHERE client_id=$1 AND active)::int AS users',[s.client])).rows[0];
 return {...s,actor:a.master?'master':'institution',definitions,matrix,configured,tokens,license:license.state(l),commercialEnforcement:control?.enforce_admissions===true,commercialRevision:Number(control?.revision||0),usage};
}
async function handle(req,res,{pool,send}){
 try{
 const a=await actor(req,pool),url=new URL(req.url,'http://localhost'),s=await scope(pool,a,url);
 if(req.method==='GET')return send(res,200,await dashboard(pool,a,s));
 if(req.method!=='POST'||!s.client)fail(400,'Selecione uma instituição.');
 const b=await read(req);
 const x=await tx(pool,async db=>{
  const sc=await scope(db,a,url);
  if(b?.action==='commercial'){
   if(!a.master)fail(403,'Somente Master pode aplicar limites comerciais.');
   if(typeof b.enabled!=='boolean'||!Number.isSafeInteger(b.revision)||b.revision<0)fail(400,'Controle comercial inválido.');
   await db.query('SELECT id FROM flow_clients WHERE id=$1 FOR UPDATE',[sc.client]);
   const prev=(await db.query('SELECT revision FROM flow_commercial_controls WHERE client_id=$1',[sc.client])).rows[0];if(Number(prev?.revision||0)!==b.revision)fail(409,'Controle alterado. Atualize a página.');
   const r=(await db.query('INSERT INTO flow_commercial_controls(client_id,enforce_admissions) VALUES($1,$2) ON CONFLICT(client_id) DO UPDATE SET enforce_admissions=EXCLUDED.enforce_admissions,revision=flow_commercial_controls.revision+1,updated_at=now() RETURNING revision',[sc.client,b.enabled])).rows[0];
   await audit(db,a,sc,'commercial',{enabled:b.enabled,revision:r.revision});return {saved:true}
  }
  if(b?.action==='entitlement'){
   if(!a.master)fail(403,'Somente Master pode disponibilizar recursos.');
   const p=normalize(b);
   // Serialize the client policy; optimistic revision prevents accidental overwrite.
   await db.query('SELECT id FROM flow_clients WHERE id=$1 FOR UPDATE',[sc.client]);
   if(p.unitIds!==null&&!p.unitIds.every(v=>sc.units.some(u=>same(u.id,v))))fail(403,'Unidade não pertence à instituição.');
   const old=(await db.query('SELECT revision FROM flow_feature_entitlements WHERE client_id=$1 AND feature=$2',[sc.client,p.feature])).rows[0];
   if(Number(old?.revision||0)!==p.revision)fail(409,'A política mudou. Atualize antes de salvar.');
   const q=await db.query('INSERT INTO flow_feature_entitlements(client_id,feature,allowed,unit_ids) VALUES($1,$2,$3,$4) ON CONFLICT(client_id,feature) DO UPDATE SET allowed=EXCLUDED.allowed,unit_ids=EXCLUDED.unit_ids,revision=flow_feature_entitlements.revision+1,updated_at=now() RETURNING feature,allowed,unit_ids,revision',[sc.client,p.feature,p.allowed,p.unitIds]);
   await audit(db,a,sc,'entitlement',{feature:p.feature,allowed:p.allowed,unitIds:p.unitIds,revision:q.rows[0].revision});return {saved:true,policy:q.rows[0]}
  }
  if(!sc.unit)fail(400,'Selecione a unidade.');
  if(b?.action==='issue_token'){
   if(!await available(db,sc.unit,'integrations'))fail(403,'Integrações não disponibilizadas pelo Master.');
   if(typeof b.label!=='string'||b.label.trim().length<2||b.label.length>80||/[\x00-\x1f\x7f]/.test(b.label)||!Number.isInteger(b.days)||b.days<1||b.days>90)fail(400,'Nome ou validade inválidos.');
   await db.query('SELECT id FROM flow_client_units WHERE id=$1 FOR UPDATE',[sc.unit]);
   const q=await db.query('SELECT count(*)::int AS total FROM flow_integration_credentials WHERE unit_id=$1 AND revoked_at IS NULL AND expires_at>now()',[sc.unit]);if(q.rows[0].total>=5)fail(409,'Máximo de cinco credenciais ativas por unidade.');
   const token='fi_'+crypto.randomBytes(32).toString('hex'),r=(await db.query('INSERT INTO flow_integration_credentials(unit_id,label,token_hash,expires_at) VALUES($1,$2,$3,now()+make_interval(days=>$4::integer)) RETURNING id,expires_at',[sc.unit,b.label.trim(),hash(token),b.days])).rows[0];
   await audit(db,a,sc,'token_issue',{id:r.id,days:b.days});return {token,id:r.id,expiresAt:r.expires_at}
  }
  if(b?.action==='revoke_token'&&uuid(b.id)){
   const r=await db.query('UPDATE flow_integration_credentials SET revoked_at=now() WHERE id=$1 AND unit_id=$2 AND revoked_at IS NULL RETURNING id',[b.id,sc.unit]);if(!r.rowCount)fail(404,'Credencial não encontrada ou revogada.');
   await audit(db,a,sc,'token_revoke',{id:b.id});return {revoked:true}
  }
  fail(400,'Ação inválida.');
 });return send(res,200,x)
 }catch(e){return send(res,e.code==='P1530'?403:e.status||503,{error:e.code==='P1530'?'Recurso não disponibilizado pelo Master.':e.status?e.message:'Controle de recursos indisponível.'})}
}
const throttle=new Map();
function rate(key,now=Date.now()){if(throttle.size>4000)for(const [k,v] of throttle)if(v.until<=now)throttle.delete(k);if(throttle.size>4000&&!throttle.has(key))return false;const p=throttle.get(key)||{count:0,until:0};const v=p.until>now?p:{count:0,until:now+60000};if(v.count>=120)return false;v.count++;throttle.set(key,v);return true}
function projectSnapshot(state){
 const curr=Object.values(state?.currents||{}),safe=x=>typeof x?.code==='string'&&/^[AP]-?\d+-\d+$/.test(x.code),coord=x=>id(x)?String(x):null,instant=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?new Date(x).toISOString():null;
 return {waiting:Array.isArray(state?.queue)?state.queue.length:0,active:curr.length,calls:curr.filter(safe).map(t=>({code:t.code,serviceId:coord(t.serviceId),destinationId:coord(t.destinationId),priority:t.priority==='preferencial'?'preferencial':'normal',calledAt:instant(t.calledAt)}))}
}
const eventSQL="SELECT id::text AS id,kind,occurred_at,service_id::text AS service_id,destination_id::text AS destination_id FROM flow_journey_events WHERE unit_id=$1 AND id>$2::bigint AND kind IN ('issue','call','recall','finish','transfer','no_show','return_queue','cancel') ORDER BY id LIMIT $3";
async function integration(req,res,{pool,send}){
 try{
 if(req.method!=='GET')fail(405,'Integração somente leitura.');
 const token=/^Bearer (.+)$/.exec(req.headers.authorization||'')?.[1]||'';
 if(!credentialPattern.test(token))fail(401,'Credencial de integração necessária.');
 if(!rate(req.socket?.remoteAddress||'unknown'))fail(429,'Limite de consulta; aguarde um minuto.');
 const q=await pool.query("SELECT c.id,c.unit_id FROM flow_integration_credentials c WHERE c.token_hash=$1 AND c.revoked_at IS NULL AND c.expires_at>now() AND flow_feature_allowed(c.unit_id,'integrations')",[hash(token)]);
 if(!q.rowCount)fail(403,'Integração indisponível ou credencial expirada.');
 const unit=q.rows[0].unit_id,url=new URL(req.url,'http://localhost');
 if(url.pathname.endsWith('/snapshot')){
  const r=(await pool.query('SELECT revision,state FROM flow_client_runtime WHERE unit_id=$1',[unit])).rows[0];
  return send(res,200,{schema:'anna.flow.snapshot.v1',unitId:String(unit),revision:String(r?.revision||0),...projectSnapshot(r?.state)})
 }
 const cursor=url.searchParams.get('after')||'0',limit=Number(url.searchParams.get('limit')||100);
 if(!/^\d{1,19}$/.test(cursor)||BigInt(cursor)>9223372036854775807n||!Number.isInteger(limit)||limit<1||limit>100)fail(400,'Cursor ou limite inválido.');
 const rows=(await pool.query(eventSQL,[unit,cursor,limit+1])).rows,events=rows.slice(0,limit).map(e=>({eventId:e.id,type:e.kind,occurredAt:e.occurred_at,serviceId:e.service_id,destinationId:e.destination_id}));
 return send(res,200,{schema:'anna.flow.events.v1',unitId:String(unit),events,nextCursor:events.at(-1)?.eventId||cursor,hasMore:rows.length>limit})
 }catch(e){return send(res,e.status||503,{error:e.status?e.message:'Integração temporariamente indisponível.'})}
}
module.exports={handle,integration,definitions,normalize,effective,available,projectSnapshot,eventSQL};
