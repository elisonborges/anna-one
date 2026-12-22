// Actual Flow HTTP and local PostgreSQL from schema-only snapshot; mock current Portal Worker only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {once} from 'node:events';
const require=createRequire(import.meta.url),{PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite(),here=new URL('.',import.meta.url);
for(const f of ['homologation-schema.sql','../migration-v1.6.0.sql','../migration-portal-sso.sql'])await db.exec(fs.readFileSync(new URL(f,here),'utf8'));
const q=async(sql,p=[])=>{const r=await db.query(sql,p);return {rows:r.rows||[],rowCount:r.rows?.length||r.affectedRows||0}};
const one=async(sql,p)=> (await q(sql,p)).rows[0];
const a=crypto.randomUUID(),other=crypto.randomUUID(),uid=crypto.randomUUID(),adminId=crypto.randomUUID(),masterId=crypto.randomUUID(),unknownId=crypto.randomUUID();
const client=(await one("INSERT INTO flow_clients(name,segment) VALUES('Instituição fictícia A','outro') RETURNING id")).id;
const unit=(await one("INSERT INTO flow_client_units(client_id,name) VALUES($1,'Unidade fictícia') RETURNING id",[client])).id;
const service=(await one("INSERT INTO flow_client_services(client_id,unit_id,name) VALUES($1,$2,'Serviço fictício') RETURNING id",[client,unit])).id;
const old=(await one("INSERT INTO flow_users(client_id,email,password_hash,role) VALUES($1,'staff@example.invalid','synthetic-password-hash','atendente') RETURNING id",[client])).id;
await q('INSERT INTO flow_portal_institution_links(portal_institution_id,client_id,created_by) VALUES($1,$2,$3)',[a,client,masterId]);
await q('INSERT INTO flow_user_units(user_id,client_id,unit_id) VALUES($1,$2,$3)',[old,client,unit]);
const tokens=new Map();
function sign(id,email,master,institutions){
 const tok=Buffer.from(JSON.stringify({alg:'RS256',typ:'JWT'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:id,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.'+crypto.randomBytes(40).toString('base64url');
 tokens.set(tok,{authenticated:true,scope:'flow-context-v1',user_id:id,email,display_name:'Fictício',master,institutions});return tok
}
const eligible=(institution_id,role='technician')=>({institution_id,name:'Instituição fictícia A',role});
const staff=sign(uid,'staff@example.invalid',false,[eligible(a)]),admin=sign(adminId,'admin@example.invalid',false,[eligible(a,'institution_admin')]),master=sign(masterId,'master@example.invalid',true,[]),denied=sign(unknownId,'denied@example.invalid',false,[]);
const realFetch=globalThis.fetch;globalThis.fetch=async(url,options={})=>{
 if(String(url)==='https://anna-one-auditoria.elisonborg.workers.dev/v1/flow/context'){
  const auth=(options.headers.Authorization||'').slice(7),c=tokens.get(auth);return new Response(JSON.stringify(c||{error:'denied'}),{status:c?200:401,headers:{'Content-Type':'application/json'}})
 }
 return realFetch(url,options)
};
let tail=Promise.resolve();async function acquire(){let release;const previous=tail;tail=new Promise(r=>release=r);await previous;return release}
require('pg').Pool=class {async query(s,p){const release=await acquire();try{return await q(s,p)}finally{release()}}async connect(){const release=await acquire();return{query:q,release}}};
process.env.DATABASE_URL='postgresql://synthetic:synthetic@127.0.0.1/synthetic';process.env.FLOW_ADMIN_TOKEN='synthetic-portal-flow-secret-1234567890';process.env.PORT=String(38000+Math.floor(Math.random()*1000));
const server=require('../server.js');if(!server.listening)await once(server,'listening');const base='http://127.0.0.1:'+server.address().port;
let checks=0;
async function request(path,expected,{body,headers={},method}={}){const r=await realFetch(base+path,{method:method||(body?'POST':'GET'),headers:{'Content-Type':'application/json',...headers},body:body?JSON.stringify(body):undefined});const data=r.status===204?{}:await r.json();assert.equal(r.status,expected,path+': '+JSON.stringify(data));checks++;return {r,data}}
async function exchange(token,institutionId,expected=200,origin='https://annaone.com.br'){
 const x=await request('/api/portal-flow/session',expected,{body:{institutionId},headers:{Origin:origin,Authorization:'Bearer '+token}});
 const cookies=x.r.headers.getSetCookie().map(v=>v.split(';')[0]).filter(v=>!v.endsWith('=')).join('; ');
 return {...x,cookies}
}
try{
 const pre=await request('/api/portal-flow/session',204,{method:'OPTIONS',headers:{Origin:'https://annaone.com.br','Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization, content-type'}});assert.equal(pre.r.headers.get('Access-Control-Allow-Credentials'),'true');
 await exchange(staff,a,403,'https://unauthorized.example.invalid');
 await exchange(denied,a,403);
 await exchange(staff,other,403);
 await request('/api/login',403,{body:{clientId:client,email:'staff@example.invalid',password:'wrong'}});
 await request('/api/central/login',403,{body:{email:'master@example.invalid',password:'wrong'}});
 await request('/api/portal-institution-auth',403,{body:{action:'login'}});
 const x=await exchange(staff,a);assert.equal(x.data.role,'atendente');assert(x.cookies.includes('flow_production_session='));assert(x.cookies.includes('flow_portal_assertion='));assert(!('token' in x.data));
 const claims=await one("SELECT count(*)::int AS n FROM flow_portal_user_links WHERE portal_user_id=$1 AND flow_user_id=$2",[uid,old]);assert.equal(claims.n,1);
 const me=await request('/api/me',200,{headers:{Cookie:x.cookies,Authorization:'Bearer Portal-Flow'}});assert.equal(me.data.userId,old);assert.equal(me.data.units[0].id,unit);
 await request('/api/tenant?unit='+unit,200,{headers:{Cookie:x.cookies,Authorization:'Bearer Portal-Flow'},body:{type:'issue',serviceId:service,requestId:crypto.randomUUID()}});
 await request('/api/features',403,{headers:{Cookie:x.cookies}});
 const y=await exchange(admin,a);assert.equal(y.data.role,'admin');assert(y.cookies.includes('flow_admin_session='));
 await request('/api/admin-page-access',200,{headers:{Cookie:y.cookies}});
 const feat=await request('/api/features?unit='+unit,200,{headers:{Cookie:y.cookies,Authorization:'Bearer Portal-Flow'}});assert.equal(feat.data.actor,'institution');
 await request('/api/institution-staff',403,{headers:{Cookie:y.cookies},body:{type:'create',email:'new@example.invalid',password:'x'}});
 const m=await exchange(master,null);assert.equal(m.data.role,'master');assert(m.cookies.includes('flow_central_session='));
 const mf=await request('/api/features',200,{headers:{Cookie:m.cookies}});assert.equal(mf.data.actor,'master');
 await request('/api/users',403,{headers:{Cookie:m.cookies},body:{}});
 await request('/api/manage-users',403,{headers:{Cookie:m.cookies},body:{type:'reset_password'}});
 await request('/api/admin',403,{headers:{Cookie:m.cookies},body:{type:'client',name:'unapproved',segment:'outro'}});
 // Worker revocation is honored after cache window (simulate 61s elapsed).
 tokens.set(staff,{...tokens.get(staff),institutions:[]});
 await q("UPDATE flow_portal_session_claims SET verified_at=now()-interval '61 seconds' WHERE portal_user_id=$1",[uid]);
 await request('/api/me',401,{headers:{Cookie:x.cookies}});
 await exchange(staff,a,403);
 assert.equal((await one('SELECT count(*)::int AS n FROM flow_users WHERE id=$1',[old])).n,1);
 const missing=x.cookies.split('; ').filter(c=>!c.startsWith('flow_portal_assertion=')).join('; ');await request('/api/me',401,{headers:{Cookie:missing}});
 // No raw token persisted: only its digest in local claims.
 const stored=await one('SELECT token_hash FROM flow_portal_session_claims WHERE portal_user_id=$1 LIMIT 1',[uid]);assert.equal(stored.token_hash,crypto.createHash('sha256').update(staff).digest('hex'));
 console.log(JSON.stringify({ok:true,checks,portal:'mock verified authority',database:'Neon schema snapshot / synthetic only'}))
}finally{await new Promise(r=>server.close(r));await db.close();globalThis.fetch=realFetch}
