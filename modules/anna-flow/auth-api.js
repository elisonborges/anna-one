'use strict';
const crypto=require('node:crypto');
const email=v=>String(v||'').trim().toLowerCase();
const hashPassword=(password,salt=crypto.randomBytes(16).toString('hex'))=>salt+':'+crypto.scryptSync(password,salt,64).toString('hex');
const checkPassword=(p,s)=>{if(typeof s!=='string'||!s.includes(':'))return false;const [salt,expected]=s.split(':');const value=hashPassword(p,salt).split(':')[1];const a=Buffer.from(value,'hex'),b=Buffer.from(expected,'hex');return a.length===b.length&&crypto.timingSafeEqual(a,b)};
const digest=v=>crypto.createHash('sha256').update(v).digest('hex');
const sendError=(send,res,status,error)=>send(res,status,{error});
async function body(req){let v='';for await(const c of req){v+=c;if(v.length>4096)throw Error('Dados excessivos')}return JSON.parse(v)}
async function session(req,pool){
 const portal=require('./portal-sso'),bearer=/^Bearer (.+)$/i.exec(req.headers.authorization||'')?.[1];
 const token=bearer&&bearer!=='Portal-Flow'?bearer:portal.readCookie(req,'flow_production_session')||portal.readCookie(req,'flow_admin_session');
 if(!token||!/^f_[a-f0-9]{64}$/.test(token))return null;
 const q=await pool.query("SELECT u.id,u.client_id,u.role,u.active,s.id session_id,pc.session_id AS portal_claim_id FROM flow_sessions s JOIN flow_users u ON u.id=s.user_id JOIN flow_clients c ON c.id=u.client_id AND c.active LEFT JOIN flow_portal_session_claims pc ON pc.session_id=s.id WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now()",[digest(token)]);
 const u=q.rows[0];if(!u?.active)return null;
 if(u.portal_claim_id&&!await portal.authorizeSession(req,pool,u.session_id,'user',u.role))return null;
 return u
}
async function adminPageSession(req,pool){const portal=require('./portal-sso'),raw=portal.readCookie(req,'flow_admin_session');if(!/^f_[a-f0-9]{64}$/.test(raw))return null;return session({...req,headers:{...req.headers,authorization:'Bearer '+raw}},pool)}
const attempts=new Map(),ipAttempts=new Map();
function rate(map,key,limit,period,now,increment=false){
 for(const [k,v] of map)if(v.until<=now)map.delete(k);
 const prior=map.get(key);if(prior&&prior.count>=limit)return false;
 if(!prior&&map.size>=4000)return false;
 if(increment)map.set(key,{count:(prior?.count||0)+1,until:prior?.until||now+period});return true
}
const verifyAsync=(password,stored)=>new Promise((resolve,reject)=>{
 const valid=typeof stored==='string'&&/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored);
 const [salt,expected]=valid?stored.split(':'):['0'.repeat(32),'0'.repeat(128)];
 crypto.scrypt(password,salt,64,(err,b)=>{if(err)return reject(err);resolve(valid&&crypto.timingSafeEqual(b,Buffer.from(expected,'hex')))})
});
async function login(req,res,{pool,send}){
 try{
  const a=await body(req),clientId=Number(a.clientId),mail=email(a.email),password=typeof a.password==='string'?a.password:'';
  const ip=String(req.socket?.remoteAddress||'unknown'),key=String(clientId)+':'+mail+':'+ip,now=Date.now();
  if(!rate(ipAttempts,ip,60,600000,now)||!rate(attempts,key,5,900000,now))return sendError(send,res,429,'Muitas tentativas. Tente novamente mais tarde');
  if(!Number.isSafeInteger(clientId)||clientId<1||mail.length>254||!/^\S+@\S+\.\S+$/.test(mail)||password.length<1||password.length>128){rate(ipAttempts,ip,60,600000,now,true);return sendError(send,res,401,'Credenciais inválidas')}
  // Reserve an attempt before the asynchronous password check, preventing parallel bypass.
  rate(ipAttempts,ip,60,600000,now,true);rate(attempts,key,5,900000,now,true);
  const q=await pool.query('SELECT u.id,u.client_id,u.role,u.password_hash FROM flow_users u JOIN flow_clients c ON c.id=u.client_id AND c.active WHERE u.client_id=$1 AND u.email=$2 AND u.active=true',[clientId,mail]);
  if(!await verifyAsync(password,q.rows[0]?.password_hash))return sendError(send,res,401,'Credenciais inválidas');
  attempts.delete(key);const p=ipAttempts.get(ip);if(p){p.count=Math.max(0,p.count-1);if(!p.count)ipAttempts.delete(ip)}
  const u=q.rows[0],secret='f_'+crypto.randomBytes(32).toString('hex');
  await pool.query("INSERT INTO flow_sessions(user_id,token_hash,expires_at) VALUES ($1,$2,now()+interval '8 hours')",[u.id,digest(secret)]);
  if(u.role==='admin'&&a.adminPortal===true)res.setHeader('Set-Cookie','flow_admin_session='+secret+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800');
  return send(res,200,{token:secret,role:u.role,clientId:u.client_id})
 }catch{return sendError(send,res,400,'Solicitação inválida')}
}
async function createUser(req,res,{pool,auth,send}){if(!(await auth(req)))return sendError(send,res,401,'Administração necessária');try{const a=await body(req),clientId=Number(a.clientId),unitId=Number(a.unitId),role=a.role,mail=email(a.email),password=String(a.password||'');if(!Number.isSafeInteger(clientId)||clientId<1||!Number.isSafeInteger(unitId)||unitId<1||!['admin','atendente'].includes(role)||!/^\S+@\S+\.\S+$/.test(mail)||password.length<12||password.length>128)throw Error('Dados inválidos');const cx=await pool.connect();try{await cx.query('BEGIN');const u=await cx.query('INSERT INTO flow_users(client_id,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,email,role',[clientId,mail,hashPassword(password),role]);await cx.query('INSERT INTO flow_user_units(user_id,client_id,unit_id) VALUES($1,$2,$3)',[u.rows[0].id,clientId,unitId]);await cx.query('COMMIT');return send(res,201,{user:u.rows[0]})}catch(e){await cx.query('ROLLBACK');throw e}finally{cx.release()}}catch(e){if(e.code==='P1531')return sendError(send,res,403,e.message);return sendError(send,res,400,e.code==='23505'?'Usuário já cadastrado':'Não foi possível cadastrar usuário')}}
async function logout(req,res,{pool,send}){const u=await session(req,pool);if(!u)return sendError(send,res,401,'Não autorizado');await pool.query('UPDATE flow_sessions SET revoked_at=now() WHERE id=$1',[u.session_id]);res.setHeader('Set-Cookie',['flow_production_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0','flow_admin_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0','flow_portal_assertion=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0']);return send(res,200,{ok:true})}
async function me(req,res,{pool,send}){try{const u=await session(req,pool);if(!u)return send(res,401,{error:'Sessão inválida'});const rows=await pool.query('SELECT un.id,un.name FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND un.active=true AND c.active=true ORDER BY un.name',[u.id]);return send(res,200,{role:u.role,userId:u.id,clientId:u.client_id,units:rows.rows})}catch{return send(res,503,{error:'Consulta indisponível'})}}
async function unitCatalog(req,res,{pool,send}){try{const u=await session(req,pool);if(!u)return send(res,401,{error:'Sessão inválida'});const url=new URL(req.url,'http://localhost');const unit=Number(url.searchParams.get('unit'));if(!Number.isSafeInteger(unit)||unit<1)return send(res,400,{error:'Unidade inválida'});const link=await pool.query('SELECT 1 FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND a.unit_id=$3 AND un.active=true AND c.active=true',[u.id,u.client_id,unit]);if(!link.rowCount)return send(res,403,{error:'Unidade não autorizada'});const [services,destinations]=await Promise.all([pool.query('SELECT id,name,priority_enabled FROM flow_client_services WHERE unit_id=$1 AND active=true ORDER BY name',[unit]),pool.query('SELECT id,name FROM flow_client_destinations WHERE unit_id=$1 AND active=true ORDER BY name',[unit])]);return send(res,200,{services:services.rows,destinations:destinations.rows})}catch{return send(res,503,{error:'Consulta indisponível'})}}
async function manageUsers(req,res,{pool,auth,send}){if(!(await auth(req)))return send(res,401,{error:'Administração central necessária'});try{if(req.method==='GET'){const url=new URL(req.url,'http://localhost'),cid=Number(url.searchParams.get('client'));if(!Number.isSafeInteger(cid)||cid<1)return send(res,400,{error:'Cliente inválido'});const q=await pool.query('SELECT id,email,role,active FROM flow_users WHERE client_id=$1 ORDER BY email',[cid]);return send(res,200,{users:q.rows})}if(req.method!=='POST')return send(res,405,{error:'Método inválido'});const a=await body(req),cid=Number(a.clientId),uid=Number(a.userId);if(!Number.isSafeInteger(cid)||cid<1||!Number.isSafeInteger(uid)||uid<1)return send(res,400,{error:'Identificação inválida'});if(!['reset_password','set_active'].includes(a.type))return send(res,400,{error:'Ação inválida'});const cx=await pool.connect();try{await cx.query('BEGIN');let result;if(a.type==='reset_password'){const password=String(a.password||'');if(password.length<12||password.length>128)throw Error('Senha deve ter 12 a 128 caracteres');result=await cx.query('UPDATE flow_users SET password_hash=$1 WHERE id=$2 AND client_id=$3 RETURNING id,email',[hashPassword(password),uid,cid])}else{if(typeof a.active!=='boolean')throw Error('Status inválido');result=await cx.query('UPDATE flow_users SET active=$1 WHERE id=$2 AND client_id=$3 RETURNING id,email,active',[a.active,uid,cid])}if(!result.rowCount)throw Error('Usuário não encontrado');await cx.query('UPDATE flow_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[uid]);await cx.query('INSERT INTO flow_admin_audit(action,client_id,details) VALUES($1,$2,$3::jsonb)',[a.type,cid,JSON.stringify({userId:uid})]);await cx.query('COMMIT');return send(res,200,{updated:result.rows[0],sessionsRevoked:true})}catch(e){await cx.query('ROLLBACK');throw e}finally{cx.release()}}catch(e){return send(res,400,{error:e.message||'Falha na operação'})}}

async function institutionStaff(req,res,{pool,send}){
try{
const actor=await session(req,pool);
if(!actor||actor.role!=='admin')return send(res,403,{error:'Administrador institucional necessário'});
const cid=actor.client_id;
if(req.method==='GET'){
const [users,units]=await Promise.all([
pool.query("SELECT u.id,u.email,u.display_name,u.active,COALESCE(array_agg(l.unit_id) FILTER (WHERE l.unit_id IS NOT NULL),'{}') AS units FROM flow_users u LEFT JOIN flow_user_units l ON l.user_id=u.id AND l.client_id=u.client_id WHERE u.client_id=$1 AND u.role='atendente' GROUP BY u.id,u.email,u.display_name,u.active ORDER BY u.display_name NULLS LAST,u.email",[cid]),
pool.query('SELECT id,name FROM flow_client_units WHERE client_id=$1 AND active=true ORDER BY name',[cid])]);
return send(res,200,{users:users.rows,units:units.rows})}
if(req.method!=='POST')return send(res,405,{error:'Método não permitido'});
const a=await body(req);
if(a.type!=='set_unit')return send(res,403,{error:'Cadastro, nome, senha e liberação de acessos somente no Portal AnnA One.'});
if(a.type==='create'){
const mail=email(a.email),password=String(a.password||''),unit=Number(a.unitId),name=String(a.displayName||'').trim().replace(/\s+/g,' ');
if(!name||name.length>160)return send(res,400,{error:'Informe o nome do atendente (até 160 caracteres)'});
if(!/^\S+@\S+\.\S+$/.test(mail)||password.length<12||password.length>128||!Number.isSafeInteger(unit)||unit<1)return send(res,400,{error:'E-mail, senha ou unidade inválidos'});
const cx=await pool.connect();try{await cx.query('BEGIN');const ok=await cx.query('SELECT 1 FROM flow_client_units WHERE id=$1 AND client_id=$2 AND active=true',[unit,cid]);if(!ok.rowCount){await cx.query('ROLLBACK');return send(res,403,{error:'Unidade não autorizada'})}
const user=await cx.query("INSERT INTO flow_users(client_id,email,display_name,password_hash,role) VALUES($1,$2,$3,$4,'atendente') RETURNING id,email,display_name",[cid,mail,name,hashPassword(password)]);
await cx.query('INSERT INTO flow_user_units(user_id,client_id,unit_id) VALUES($1,$2,$3)',[user.rows[0].id,cid,unit]);
await cx.query('INSERT INTO flow_admin_audit(action,client_id,details) VALUES($1,$2,$3::jsonb)',['staff_created',cid,JSON.stringify({actorId:actor.id,userId:user.rows[0].id,unitId:unit})]);await cx.query('COMMIT');return send(res,201,{user:user.rows[0]})}catch(e){await cx.query('ROLLBACK');if(e.code==='23505')return send(res,409,{error:'Funcionário já cadastrado'});throw e}finally{cx.release()}}
const uid=Number(a.userId);if(!Number.isSafeInteger(uid)||uid<1)return send(res,400,{error:'Funcionário inválido'});
const cx=await pool.connect();try{await cx.query('BEGIN');
let result;
if(a.type==='set_name'){
 const name=String(a.displayName||'').trim().replace(/\s+/g,' ');
 if(!name||name.length>160){await cx.query('ROLLBACK');return send(res,400,{error:'Informe um nome válido (até 160 caracteres)'})}
 result=await cx.query("UPDATE flow_users SET display_name=$1 WHERE id=$2 AND client_id=$3 AND role='atendente' RETURNING id,display_name",[name,uid,cid]);
}
else if(a.type==='set_active'&&typeof a.active==='boolean')result=await cx.query("UPDATE flow_users SET active=$1 WHERE id=$2 AND client_id=$3 AND role='atendente' RETURNING id,active",[a.active,uid,cid]);
else if(a.type==='reset_password'&&String(a.password||'').length>=12&&String(a.password||'').length<=128)result=await cx.query("UPDATE flow_users SET password_hash=$1 WHERE id=$2 AND client_id=$3 AND role='atendente' RETURNING id",[hashPassword(a.password),uid,cid]);
else if(a.type==='set_unit'){const unit=Number(a.unitId);if(!Number.isSafeInteger(unit)||unit<1){await cx.query('ROLLBACK');return send(res,400,{error:'Unidade inválida'})}const permitted=await cx.query('SELECT 1 FROM flow_client_units WHERE id=$1 AND client_id=$2 AND active=true',[unit,cid]);if(!permitted.rowCount){await cx.query('ROLLBACK');return send(res,403,{error:'Unidade não autorizada'})}
const exists=await cx.query("SELECT 1 FROM flow_users WHERE id=$1 AND client_id=$2 AND role='atendente'",[uid,cid]);if(!exists.rowCount){await cx.query('ROLLBACK');return send(res,404,{error:'Funcionário não encontrado'})}
await cx.query('DELETE FROM flow_user_units WHERE user_id=$1 AND client_id=$2',[uid,cid]);await cx.query('INSERT INTO flow_user_units(user_id,client_id,unit_id) VALUES($1,$2,$3)',[uid,cid,unit]);result={rows:[{id:uid,unitId:unit}],rowCount:1}
}else{await cx.query('ROLLBACK');return send(res,400,{error:'Operação inválida'})}
if(!result.rowCount){await cx.query('ROLLBACK');return send(res,404,{error:'Funcionário não encontrado'})}
await cx.query('UPDATE flow_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[uid]);
await cx.query('INSERT INTO flow_admin_audit(action,client_id,details) VALUES($1,$2,$3::jsonb)',[a.type,cid,JSON.stringify({actorId:actor.id,userId:uid})]);
await cx.query('COMMIT');return send(res,200,{updated:result.rows[0]})}catch(e){await cx.query('ROLLBACK');throw e}finally{cx.release()}
}catch(e){if(e.code==='P1531')return send(res,403,{error:e.message});return send(res,503,{error:'Não foi possível gerenciar funcionários'})}}

module.exports={institutionStaff,session,adminPageSession,login,logout,createUser,me,unitCatalog,manageUsers};
