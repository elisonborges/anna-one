// Local disposable PostgreSQL only: maps the Neon HTTP wire format to real pg SQL.
// No production credentials or Internet traffic; all Portal identities are simulated.
import {Client} from 'pg';
import {neonConfig} from '@neondatabase/serverless';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import worker from '../../src/worker.js';
const connection=process.env.INVENTORY_E2E_URL;
if(!connection)throw Error('INVENTORY_E2E_URL must identify a local disposable test database.');
const url=new URL(connection);if(!['127.0.0.1','localhost'].includes(url.hostname)||url.protocol!=='postgres:')throw Error('Only local disposable PostgreSQL allowed');
const owner=()=>new Client({connectionString:connection});
const rawTypes={getTypeParser:()=>v=>v};
export async function setupOperational(){
 const c=owner();await c.connect();
 const fixture=await c.query("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='inventory_authority_fixture') ok");assert.equal(fixture.rows[0].ok,true,'must use CI fixture database');
 const orgA=randomUUID(),orgB=randomUUID(),admin=randomUUID(),operator=randomUUID(),viewer=randomUUID(),other=randomUUID(),master=randomUUID();
 const [mod]= (await c.query("SELECT id FROM public.modules WHERE code='inventario'")).rows;assert.ok(mod);
 await c.query('INSERT INTO public.institutions(id,name,status,parent_institution_id) VALUES($1,$2,$3,NULL),($4,$5,$3,NULL)',[orgA,'Instituição fictícia A','active',orgB,'Instituição fictícia B']);
 for(const [u,name,role,o] of [[admin,'Admin fictício','institution_admin',orgA],[operator,'Operador fictício','technician',orgA],[viewer,'Responsável fictício','teacher',orgA],[other,'Admin B','institution_admin',orgB]]){await c.query('INSERT INTO neon_auth."user"(id,"emailVerified",banned,name) VALUES($1,true,false,$2)',[u,name]);await c.query('INSERT INTO public.memberships VALUES($1,$2,$3,true)',[o,u,role]);await c.query('INSERT INTO public.user_module_permissions VALUES($1,$2,$3,true)',[o,u,mod.id]);}
 for(const o of [orgA,orgB])await c.query('INSERT INTO business.master_effective_institution_modules VALUES($1,$2,true)',[o,mod.id]);
 await c.query('GRANT EXECUTE ON FUNCTION anna_inventory_authority.device_org_allowed_v1(uuid,text),anna_inventory_authority.custody_candidates_v1(uuid,uuid,text) TO inventory_authority_fixture');
 const identities={admin,operator,viewer,other,master};
 const env={DATABASE_URL:'postgres://inventory_app:fixture@inventory.invalid/inventory',INVENTORY_AUTHORITY_DATABASE_URL:'postgres://authority_fixture:fixture@central.invalid/neondb',
 AUTHORITY:{fetch:async req=>{const token=req.headers.get('Authorization')?.replace(/^Bearer /,'').replace(/\.fixture\.token$/,'');const u=identities[token];if(!u)return new Response('{}',{status:401});const path=new URL(req.url).pathname;if(path==='/v1/flow/context')return Response.json({authenticated:true,scope:'flow-context-v1',user_id:u,master:token==='master'});if(path==='/v1/admin/institutions'&&token==='master')return Response.json({items:[{id:orgA,name:'Instituição fictícia A',status:'active'},{id:orgB,name:'Instituição fictícia B',status:'active'}]});return new Response('{}',{status:403});}}};
 let dbCalls=0,httpCalls=0;
 neonConfig.fetchFunction=async(_u,init)=>{
  const config=new URL(new Headers(init.headers).get('Neon-Connection-String'));assert.ok(['inventory.invalid','central.invalid'].includes(config.hostname),'no remote DB');
  const role=config.hostname==='inventory.invalid'?'inventory_app':'inventory_authority_fixture',client=owner();await client.connect();dbCalls++;
  try{await client.query('BEGIN');await client.query('SET LOCAL ROLE '+role);const payload=JSON.parse(init.body),queries=payload.queries||[payload],results=[];
   for(const q of queries){const r=await client.query({text:q.query,values:q.params,rowMode:'array',types:rawTypes});results.push({fields:r.fields,rows:r.rows,rowCount:r.rowCount,command:r.command});}
   await client.query('COMMIT');return Response.json(payload.queries?{results}:results[0]);
  }catch(e){await client.query('ROLLBACK');return Response.json({message:e.message,code:e.code,detail:e.detail,constraint:e.constraint},{status:400});}finally{await client.end();}
 };
 async function call(path,{token='admin',org=orgA,method='GET',body,expect=200}={}){
  httpCalls++;const headers={Origin:'https://annaone.com.br',...(token?{Authorization:'Bearer '+token}:{}),...(org?{'X-Organization-Id':org}:{}),...(body?{'Content-Type':'application/json'}:{})};
  const req=new Request('https://inventory.invalid/api/v1'+path,{method,headers,...(body?{body:JSON.stringify(body)}:{})});const response=await worker.fetch(req,env);const data=await response.json();assert.equal(response.status,expect,`${method} ${path}: ${JSON.stringify(data)}`);return data;
 }
 return {orgA,orgB,admin,operator,viewer,other,master,env,c,call,counts:()=>({httpCalls,dbCalls}),close:()=>c.end()};
}
