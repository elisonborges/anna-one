'use strict';
const crypto=require('node:crypto'),auth=require('./auth-api');
const off={name_mode:'off',document_mode:'off',triage_enabled:false,view_mode:'issuer',retention_days:null};
const modes=['off','optional','required'],triages=['informacao','cadastro','encaminhamento','retorno'];
const kinds=['CPF','RG','PASSAPORTE','OUTRO'];
const validId=v=>/^\d+$/.test(String(v??''))&&Number.isSafeInteger(Number(v))&&Number(v)>0;
const clean=(v,max)=>{if(v==null||v==='')return null;if(typeof v!=='string'||v.length>max||/[\x00-\x1f\x7f]/.test(v))throw Error('Campo de recepção inválido');return v.trim()||null};
const normal=v=>v.normalize('NFKC').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ').trim();
function normalizePolicy(a){if(!modes.includes(a.name_mode)||!modes.includes(a.document_mode)||typeof a.triage_enabled!=='boolean'||a.name_mode==='off'&&a.document_mode!=='off')throw Error('Política inválida');const view=a.view_mode??'issuer',days=a.retention_days??null;if(!['unit_attendant','issuer','admin'].includes(view)||days!==null&&(!Number.isInteger(days)||days<1||days>3650))throw Error('Política inválida');return {name_mode:a.name_mode,document_mode:a.document_mode,triage_enabled:a.triage_enabled,view_mode:view,retention_days:days}}
async function policy(db,service){const q=await db.query('SELECT name_mode,document_mode,triage_enabled,view_mode,retention_days FROM flow_reception_policies WHERE service_id=$1',[service]);return q.rows[0]||off}
function prepare(p,raw,user,unit,service,secret=process.env.FLOW_RECEPTION_FINGERPRINT_KEY||process.env.FLOW_ADMIN_TOKEN){
 if(raw!=null&&(!user||!['admin','atendente'].includes(user.role)))throw Error('Recepção identificada exige funcionário autenticado');
 if(p.name_mode==='required'&&!user)throw Error('Este serviço exige emissão na recepção autenticada');
 if(raw!=null&&(typeof raw!=='object'||Array.isArray(raw)))throw Error('Dados de recepção inválidos');
 const a=raw||{},name=clean(a.name,120),social=clean(a.socialName,120),kind=clean(a.documentKind,20),doc=clean(a.document,45),triage=clean(a.triage,30);
 if(p.name_mode==='off'&&(name||social))throw Error('Identificação desativada neste serviço');
 if(p.name_mode==='required'&&!name)throw Error('Informe o nome para este serviço');
 if(!name&&social)throw Error('Informe o nome junto ao nome social');
 if(p.document_mode==='off'&&(kind||doc))throw Error('Documento não permitido neste serviço');
 if(p.document_mode==='required'&&!doc)throw Error('Documento necessário para este serviço');
 if((kind||doc)&&(!kinds.includes(kind)||!doc||!name))throw Error('Informe tipo, número e nome para o documento');
 if(triage&&(!p.triage_enabled||!triages.includes(triage)))throw Error('Triagem administrativa não autorizada');
 if(!name&&!triage)return null;
 if(!user)throw Error('Recepção identificada exige funcionário autenticado');
 const number=doc?.toUpperCase().replace(/[^A-Z0-9]/g,'');
 if(doc&&(!number||number.length<4||number.length>32||kind==='CPF'&&!/^\d{11}$/.test(number)))throw Error('Número de documento inválido');
 if(name&&(!secret||secret.length<24))throw Error('Identificação temporariamente indisponível');
 const identity=number?kind+':'+number:'nome:'+normal(name||'');
 const fingerprint=name?crypto.createHmac('sha256',secret).update(JSON.stringify(['flow-reception-v1',String(unit),String(service),identity])).digest('hex'):null;
 return {name,social,kind,mask:number?'••••'+number.slice(-4):null,fingerprint,triage,confirmDuplicate:a.confirmDuplicate===true}
}
async function save(db,record,user,unit,service,ticket,state){
 if(!record)return;
 const open=[...state.queue,...Object.values(state.currents||{}),...(state.noShows||[])].map(x=>x.journeyId).filter(Boolean);
 if(record.fingerprint&&open.length){
  const d=await db.query('SELECT 1 FROM flow_reception_records WHERE unit_id=$1 AND service_id=$2 AND fingerprint=$3 AND journey_id=ANY($4::uuid[]) LIMIT 1',[unit,service,record.fingerprint,open]);
  if(d.rowCount&&!record.confirmDuplicate)throw Error('POSSIVEL_DUPLICIDADE: já existe atendimento aberto para identificação semelhante. Confirme com o cidadão antes de emitir novamente.');
 }
 await db.query('INSERT INTO flow_reception_records(journey_id,client_id,unit_id,service_id,actor_id,person_name,social_name,document_kind,document_mask,fingerprint,triage) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[ticket.journeyId,user.client_id,unit,service,user.id,record.name,record.social,record.kind,record.mask,record.fingerprint,record.triage]);
 await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['reception_issue',user.client_id,unit,JSON.stringify({journeyId:ticket.journeyId,serviceId:service,actorId:user.id,duplicateConfirmed:record.confirmDuplicate})]);
}
async function handle(req,res,{pool,send}){
 try{
 const u=await auth.session(req,pool)||await auth.adminPageSession(req,pool);
 if(!u||!['admin','atendente'].includes(u.role))return send(res,403,{error:'Funcionário autenticado necessário'});
 const url=new URL(req.url,'http://localhost'),unit=url.searchParams.get('unit'),service=url.searchParams.get('service');
 if(!unit&&req.method==='GET'&&u.role==='admin'){
  const q=await pool.query('SELECT un.id,un.name FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id AND un.client_id=a.client_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND un.active AND c.active ORDER BY un.name',[u.id,u.client_id]);return send(res,200,{units:q.rows});
 }
 if(!validId(unit))return send(res,400,{error:'Unidade inválida'});
 const scope=await pool.query('SELECT 1 FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id AND un.client_id=a.client_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND a.unit_id=$3 AND un.active AND c.active',[u.id,u.client_id,unit]);
 if(!scope.rowCount)return send(res,403,{error:'Unidade não autorizada'});
 const jid=url.searchParams.get('journey');
 if(jid&&req.method==='GET'){
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jid))return send(res,400,{error:'Jornada inválida'});
  const q=await pool.query("SELECT r.person_name,r.social_name,r.document_kind,r.document_mask,r.triage FROM flow_reception_records r JOIN flow_client_runtime rt ON rt.unit_id=r.unit_id LEFT JOIN flow_reception_policies p ON p.service_id=r.service_id WHERE r.journey_id=$1 AND r.client_id=$2 AND r.unit_id=$3 AND ($4::text='admin' OR COALESCE(p.view_mode,'issuer')='unit_attendant' OR (COALESCE(p.view_mode,'issuer')='issuer' AND r.actor_id=$5::bigint)) AND (p.retention_days IS NULL OR r.created_at+make_interval(days=>p.retention_days)>now()) AND EXISTS(SELECT 1 FROM jsonb_each(COALESCE(rt.state->'currents','{}'::jsonb)) c WHERE c.value->>'journeyId'=$1::text)",[jid,u.client_id,unit,u.role,u.id]);
  if(!q.rowCount)return send(res,404,{error:'Sem identificação disponível neste atendimento'});
  await pool.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['reception_view',u.client_id,unit,JSON.stringify({journeyId:jid,actorId:u.id})]);
  return send(res,200,{record:q.rows[0]});
 }
 if(req.method==='GET'&&!service){const q=await pool.query('SELECT s.id,s.name,COALESCE(p.name_mode,\'off\') AS name_mode,COALESCE(p.document_mode,\'off\') AS document_mode,COALESCE(p.triage_enabled,false) AS triage_enabled,COALESCE(p.view_mode,\'issuer\') AS view_mode,p.retention_days FROM flow_client_services s LEFT JOIN flow_reception_policies p ON p.service_id=s.id WHERE s.unit_id=$1 AND s.client_id=$2 AND s.active ORDER BY s.name',[unit,u.client_id]);return send(res,200,{services:q.rows})}
 if(!validId(service))return send(res,400,{error:'Serviço inválido'});
 if(!(await pool.query('SELECT 1 FROM flow_client_services WHERE id=$1 AND unit_id=$2 AND client_id=$3 AND active',[service,unit,u.client_id])).rowCount)return send(res,403,{error:'Serviço não autorizado'});
 if(req.method==='GET')return send(res,200,{policy:await policy(pool,service)});
 if(req.method!=='POST'||u.role!=='admin')return send(res,403,{error:'Administrador necessário'});
 let raw='';for await(const c of req){raw+=c;if(raw.length>2048)return send(res,413,{error:'Dados excessivos'})}
 let p;try{p=normalizePolicy(JSON.parse(raw))}catch{return send(res,400,{error:'Política inválida'})}
 const db=await pool.connect();try{await db.query('BEGIN');await db.query('INSERT INTO flow_reception_policies(service_id,name_mode,document_mode,triage_enabled,view_mode,retention_days) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(service_id) DO UPDATE SET name_mode=EXCLUDED.name_mode,document_mode=EXCLUDED.document_mode,triage_enabled=EXCLUDED.triage_enabled,view_mode=EXCLUDED.view_mode,retention_days=EXCLUDED.retention_days,updated_at=now()',[service,p.name_mode,p.document_mode,p.triage_enabled,p.view_mode,p.retention_days]);await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['reception_policy',u.client_id,unit,JSON.stringify({service,actorId:u.id,...p})]);await db.query('COMMIT')}catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}
 return send(res,200,{policy:p});
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,503,{error:'Recepção indisponível'})}
}
module.exports={handle,policy,prepare,save,normalizePolicy};
