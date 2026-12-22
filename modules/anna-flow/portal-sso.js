'use strict';
const crypto=require('node:crypto');
const WORKER='https://anna-one-auditoria.elisonborg.workers.dev/v1/flow/context';
const PORTAL='https://annaone.com.br/app/flow-acesso.html';
const ORIGINS=new Set(['https://annaone.com.br','https://www.annaone.com.br']);
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const uuid=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v||''));
const jwtOk=v=>typeof v==='string'&&v.length<=3500&&/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const roleFor=r=>r==='institution_admin'?'admin':'atendente';
const same=(a,b)=>String(a)===String(b);
function decodeExpiry(jwt){try{const x=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url'));return Number.isFinite(x.exp)?x.exp*1000:0}catch{return 0}}
async function context(jwt,fetcher=fetch){
 if(!jwtOk(jwt)||decodeExpiry(jwt)<=Date.now())fail(401,'Sessão do Portal inválida ou expirada.');
 const c=new AbortController(),timer=setTimeout(()=>c.abort(),8000);
 try{
  const r=await fetcher(WORKER,{method:'GET',headers:{Authorization:'Bearer '+jwt},cache:'no-store',redirect:'error',signal:c.signal});
  if(r.status===401||r.status===403)fail(403,'Conta não autorizada no Portal.');
  if(!r.ok)fail(503,'Autorização do Portal temporariamente indisponível.');
  const data=await r.json();
  if(data?.authenticated!==true||data.scope!=='flow-context-v1'||!uuid(data.user_id)||typeof data.email!=='string'||!/^\S+@\S+\.\S+$/.test(data.email)||data.email.length>254||typeof data.master!=='boolean'||!Array.isArray(data.institutions))fail(403,'Autorização do Portal inválida.');
  return data
 }finally{clearTimeout(timer)}
}
function select(c,institutionId){if(c.master)return {role:'master',institution:null};const i=c.institutions.find(x=>uuid(x.institution_id)&&same(x.institution_id,institutionId)&&typeof x.role==='string'&&typeof x.name==='string');if(!i)fail(403,'AnnA Flow não liberado para esta instituição no Portal.');return {role:roleFor(i.role),institution:i}}
function readCookie(req,key){return (req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(key+'='))?.slice(key.length+1)||''}
const cookie=(name,value,max)=>name+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+max;
async function authorizeSession(req,pool,sessionId,sessionType,role){
 // Existing short-lived legacy sessions are not destroyed mid-attendance.
 // Every newly issued session has a Portal assertion and revalidates its scope.
 const q=await pool.query('SELECT session_type,portal_user_id,portal_institution_id,role,token_hash,verified_at,expires_at FROM flow_portal_session_claims WHERE session_id=$1',[sessionId]);
 const p=q.rows[0];if(!p)return true;
 const jwt=readCookie(req,'flow_portal_assertion');
 if(p.session_type!==sessionType||p.role!==role||!jwtOk(jwt)||hash(jwt)!==p.token_hash||+new Date(p.expires_at)<=Date.now()||decodeExpiry(jwt)<=Date.now())return false;
 if(Date.now()-+new Date(p.verified_at)<60000)return true;
 try{
  const c=await context(jwt),s=select(c,p.portal_institution_id);
  if(!same(c.user_id,p.portal_user_id)||s.role!==p.role||s.role!=='master'&&!same(s.institution?.institution_id,p.portal_institution_id))return false;
  await pool.query('UPDATE flow_portal_session_claims SET verified_at=now() WHERE session_id=$1',[sessionId]);return true
 }catch{return false}
}
async function projection(db,c,s){
 const i=s.institution;
 // Mapping uses Portal UUID only. Never infer an institution or merge by name.
 await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[String(i.institution_id)]);
 let link=(await db.query('SELECT l.client_id,c.active FROM flow_portal_institution_links l JOIN flow_clients c ON c.id=l.client_id WHERE l.portal_institution_id=$1',[i.institution_id])).rows[0];
 if(!link){
  const conflict=await db.query('SELECT id FROM flow_clients WHERE lower(trim(name))=lower(trim($1)) LIMIT 1',[i.name]);if(conflict.rowCount)fail(409,'Instituição existente exige vínculo explícito pelo Master; nenhum cadastro duplicado foi criado.');
  const row=(await db.query("INSERT INTO flow_clients(name,segment) VALUES($1,'outro') RETURNING id",[i.name.slice(0,160)])).rows[0];
  await db.query('INSERT INTO flow_portal_institution_links(portal_institution_id,client_id,created_by) VALUES($1,$2,$3)',[i.institution_id,row.id,c.user_id]);link={client_id:row.id,active:true};
  await db.query("INSERT INTO flow_admin_audit(action,client_id,details) VALUES('portal_institution_projected',$1,$2::jsonb)",[row.id,JSON.stringify({portalInstitutionId:i.institution_id,portalUserId:c.user_id})])
 }
 if(!link.active)fail(403,'Instituição indisponível no Flow. Procure o Master.');
 const cid=link.client_id;
 let u=(await db.query('SELECT u.id,u.active,u.role,u.email FROM flow_portal_user_links l JOIN flow_users u ON u.id=l.flow_user_id AND u.client_id=l.client_id WHERE l.portal_user_id=$1 AND l.client_id=$2 FOR UPDATE OF u',[c.user_id,cid])).rows[0];
 if(!u){
  const existing=await db.query('SELECT id,active,role,email FROM flow_users WHERE client_id=$1 AND lower(email)=lower($2) FOR UPDATE',[cid,c.email]);
  if(existing.rows.length>1)fail(409,'Conta local ambígua. Procure o Master.');
  u=existing.rows[0]||null;
  if(u){
   const used=await db.query('SELECT 1 FROM flow_portal_user_links WHERE client_id=$1 AND flow_user_id=$2 AND portal_user_id<>$3',[cid,u.id,c.user_id]);if(used.rowCount)fail(409,'Conta local já vinculada a outra identidade.');
   if(!u.active)fail(403,'Conta local inativa; o Master precisa conciliar o vínculo.');
  }else{
   const random=crypto.randomBytes(32).toString('hex'),salt=crypto.randomBytes(16).toString('hex'),password=salt+':'+crypto.scryptSync(random,salt,64).toString('hex');
   u=(await db.query('INSERT INTO flow_users(client_id,email,display_name,password_hash,role) VALUES($1,$2,$3,$4,$5) RETURNING id,active,role,email',[cid,c.email.slice(0,254),typeof c.display_name==='string'?c.display_name.slice(0,160):null,password,s.role])).rows[0]
  }
  await db.query('INSERT INTO flow_portal_user_links(portal_user_id,client_id,flow_user_id) VALUES($1,$2,$3)',[c.user_id,cid,u.id]);
  await db.query("INSERT INTO flow_admin_audit(action,client_id,details) VALUES('portal_user_projected',$1,$2::jsonb)",[cid,JSON.stringify({portalUserId:c.user_id,flowUserId:u.id})])
 }
 if(!u.active)fail(403,'Conta local inativa; o Master precisa conciliar o vínculo.');
 if(u.role!==s.role){
  if(u.role==='admin'&&s.role==='atendente')await db.query('DELETE FROM flow_user_units WHERE user_id=$1 AND client_id=$2',[u.id,cid]);
  await db.query('UPDATE flow_users SET role=$1 WHERE id=$2 AND client_id=$3',[s.role,u.id,cid]);
  await db.query('UPDATE flow_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[u.id]);
 }
 // Portal administrator can configure its institution's units; staff retains
 // existing local unit assignments, otherwise sole active unit only.
 if(s.role==='admin')await db.query('INSERT INTO flow_user_units(user_id,client_id,unit_id) SELECT $1,$2,id FROM flow_client_units WHERE client_id=$2 AND active ON CONFLICT DO NOTHING',[u.id,cid]);
 else{
  const assigned=await db.query('SELECT 1 FROM flow_user_units WHERE user_id=$1 AND client_id=$2 LIMIT 1',[u.id,cid]);
  if(!assigned.rowCount){const units=await db.query('SELECT id FROM flow_client_units WHERE client_id=$1 AND active ORDER BY id LIMIT 2',[cid]);if(units.rows.length===1)await db.query('INSERT INTO flow_user_units(user_id,client_id,unit_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[u.id,cid,units.rows[0].id])}
 }
 return {userId:u.id,clientId:cid}
}
async function handle(req,res,{pool,send}){
 const origin=req.headers.origin||'';
 if(!ORIGINS.has(origin))return send(res,403,{error:'Acesso somente pelo Portal AnnA One.'});
 res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Access-Control-Allow-Credentials','true');res.setHeader('Access-Control-Allow-Headers','authorization, content-type');res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Vary','Origin');
 if(req.method==='OPTIONS'){res.writeHead(204);return res.end()}
 if(req.method!=='POST')return send(res,405,{error:'Método inválido.'});
 try{
  const jwt=/^Bearer (.+)$/i.exec(req.headers.authorization||'')?.[1],c=await context(jwt);
  let raw='';for await(const v of req){raw+=v;if(raw.length>1024)fail(413,'Dados excessivos.')}
  const body=JSON.parse(raw||'{}'),s=select(c,body.institutionId);
  const seconds=Math.min(3600,Math.floor((decodeExpiry(jwt)-Date.now())/1000));if(seconds<30)fail(401,'Renove a sessão no Portal.');
  const expires=new Date(Date.now()+seconds*1000),secret=(s.role==='master'?'fc_':'f_')+crypto.randomBytes(32).toString('hex');
  const db=await pool.connect();let result;
  try{
   await db.query('BEGIN');let sessionId;
   if(s.role==='master'){
    sessionId=(await db.query('INSERT INTO flow_master_sessions(supabase_user_id,token_hash,email,expires_at) VALUES($1,$2,$3,$4) RETURNING id',[c.user_id,hash(secret),c.email,expires])).rows[0].id;
    result={role:'master',redirect:'/admin.html#overview'}
   }else{
    const p=await projection(db,c,s);sessionId=(await db.query('INSERT INTO flow_sessions(user_id,token_hash,expires_at) VALUES($1,$2,$3) RETURNING id',[p.userId,hash(secret),expires])).rows[0].id;result={role:s.role,redirect:s.role==='admin'?'/admin.html#overview':'/operator.html'};
   }
   await db.query('INSERT INTO flow_portal_session_claims(session_id,session_type,portal_user_id,portal_institution_id,role,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[sessionId,s.role==='master'?'master':'user',c.user_id,s.institution?.institution_id||null,s.role,hash(jwt),expires]);
   await db.query('COMMIT')
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
  const key=s.role==='master'?'flow_central_session':s.role==='admin'?'flow_admin_session':'flow_production_session';
  res.setHeader('Set-Cookie',[...['flow_central_session','flow_admin_session','flow_production_session'].map(k=>cookie(k,k===key?secret:'',k===key?seconds:0)),cookie('flow_portal_assertion',jwt,seconds)]);
  return send(res,200,result)
 }catch(e){return send(res,e.code==='P1531'?403:e.status||503,{error:e.code==='P1531'?'Limite comercial configurado pelo Master.':e.status?e.message:'Não foi possível concluir a autenticação do Portal.'})}
}
module.exports={handle,context,select,authorizeSession,readCookie,PORTAL,roleFor};
