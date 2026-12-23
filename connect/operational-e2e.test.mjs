import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {stripTypeScriptTypes} from 'node:module';import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(), A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',M='11111111-1111-4111-8111-111111111111',I='22222222-2222-4222-8222-222222222222',T='33333333-3333-4333-8333-333333333333';
const op='44444444-4444-4444-8444-444444444444',op2='55555555-5555-4555-8555-555555555555',rev='66666666-6666-4666-8666-666666666666',rev2='77777777-7777-4777-8777-777777777777',C='reception-flow';
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
create table connect_governance_policies(institution_id uuid,contract_code text,allowed boolean default false,request_state text default 'none',revision int,changed_by uuid,changed_at timestamptz default now(),primary key(institution_id,contract_code));
create table connect_governance_history(id bigint generated always as identity primary key,institution_id uuid,contract_code text,revision int,action text,actor_role text,actor_id uuid,previous_allowed bool,allowed bool,previous_request text,request_state text,changed_at timestamptz default now());
create table connect_institution_links(id bigint generated always as identity primary key,core_institution_id uuid);
create table connect_events(id bigint generated always as identity primary key,occurred_at timestamptz default now(),source text default 'connect',event_type text,severity text,summary text,context jsonb default '{}',actor_id uuid);
create table connect_occurrences(id bigint generated always as identity primary key,event_id bigint unique references connect_events(id),status text default 'open',created_at timestamptz default now(),updated_at timestamptz default now());
create table connect_occurrence_actions(id bigint generated always as identity primary key,occurrence_id bigint references connect_occurrences(id),old_status text,new_status text,acted_at timestamptz default now(),note text default '',actor_id uuid);
grant select,insert on connect_events to service_role;grant usage,select on sequence connect_events_id_seq to service_role;`);
for(const path of ['operational-fixture-rpcs.sql','edge/migrations/20261223191400_connect_native_commands.sql','edge/migrations/20261223194400_connect_command_reconciliation.sql'])await db.exec(await readFile(new URL('./'+path,import.meta.url),'utf8'));
const q=async(s,p=[])=> (await db.query(s,p)).rows;
const ident=s=>{assert.match(s,/^[a-z_][a-z_0-9]*$/);return s};
const auth=id=>'Bearer e30.'+Buffer.from(JSON.stringify({sub:id})).toString('base64url')+'.fixture';
const state=new Map([[A,{enabled:false,revision:0}],[B,{enabled:false,revision:0}]]);let handler,writes=0,fail=false,requests=0;const durations=[];
globalThis.Deno={serve:f=>handler=f,env:{get:k=>({SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture'})[k]}};
const rpcArgs={connect_governance_change_v1:['p_institution','p_contract','p_action','p_expected','p_actor','p_role'],connect_native_reconcile_v1:['p_operation','p_review','p_institution','p_actor','p_observed'],connect_start_occurrence_v2:['p_event_id','p_actor'],connect_change_occurrence_v2:['p_id','p_status','p_expected','p_note','p_actor']};
globalThis.fetch=async(input,o={})=>{
 const u=new URL(input),method=o.method||'GET',body=o.body?JSON.parse(o.body):null;requests++;
 if(u.hostname.includes('workers.dev')){
  const who=JSON.parse(Buffer.from(o.headers.Authorization.split('.')[1],'base64url')).sub;
  if(u.pathname.endsWith('/authorize'))return Response.json({admin_authorized:who===M});
  if(u.pathname.endsWith('/admin/institutions'))return Response.json({items:[{id:A,name:'A'},{id:B,name:'B'}]});
  if(u.pathname.endsWith('/institution/me'))return Response.json({authorized:true,institutions:[{id:A,name:'A',role:who===I?'institution_admin':'teacher'},{id:B,name:'B',role:'teacher'}]});
  if(u.pathname==='/v1/connect/native-policy'){
   if(who!==M)return new Response(null,{status:403});
   const org=body?.institution_id||u.searchParams.get('institution_id'),c=body?.contract||u.searchParams.get('contract'),s=state.get(org);
   if(method==='POST'){writes++;if(fail)return new Response(null,{status:503});if(s.enabled!==body.expected_enabled||String(s.revision)!==body.expected_revision)return new Response(null,{status:409});s.enabled=body.enabled;s.revision++;}
   return Response.json({contract_code:c,state:'observed',enabled:s.enabled,available:s.enabled,revision:c.startsWith('reception-')?String(s.revision):null,can_change:true,can_enable:true})
  }
  if(u.pathname==='/v1/agenda/display')return Response.json({master:who===M,enabled:false,agenda_enabled:true});
  throw Error('unhandled worker path '+u.pathname)
 }
 const table=ident(u.pathname.split('/').at(-1));
 try{
  if(u.pathname.includes('/rpc/')){const args=rpcArgs[table];assert.ok(args,table);const result=(await q('select '+table+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as r',args.map(k=>body[k])))[0].r;return Response.json(result)}
  if(method==='POST'){const keys=Object.keys(body).map(ident);await q('insert into '+table+'('+keys.join(',')+') values('+keys.map((_,i)=>'$'+(i+1)).join(',')+')',keys.map(k=>body[k]));return new Response(null,{status:201})}
  const binds=[],where=[];for(const [key,value] of u.searchParams){if(['select','order','limit','offset'].includes(key))continue;ident(key);if(value.startsWith('eq.')){binds.push(value.slice(3));where.push(key+'=$'+binds.length)}else if(value.startsWith('in.(')){const values=value.slice(4,-1).split(',');where.push(key+' in ('+values.map(v=>{binds.push(v);return '$'+binds.length}).join(',')+')')}else throw Error('unsupported filter '+key+':'+value)}
  const filter=where.length?' where '+where.join(' and '):'';
  if(method==='PATCH'){const keys=Object.keys(body).map(ident);const setters=keys.map(k=>{binds.push(body[k]);return k+'=$'+binds.length});await q('update '+table+' set '+setters.join(',')+filter,binds);return new Response(null,{status:204})}
  const order=u.searchParams.get('order')?.split(',').map(x=>{const [k,dir]=x.split('.');return ident(k)+' '+(dir==='desc'?'desc':'asc')}).join(',');const limit=Number(u.searchParams.get('limit')||1000);
  return Response.json(await q('select * from '+table+filter+(order?' order by '+order:'')+' limit '+limit,binds))
 }catch(e){return Response.json({message:e.message},{status:e.code==='23505'?409:400})}
};
const src=(await readFile(new URL('./edge/anna-connect-institutions/index.ts',import.meta.url),'utf8')).replace('import postgres from "npm:postgres@3.4.7";','const postgres=()=>{throw Error("unused")};');await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(src,{mode:'strip'})).toString('base64'));
async function call(mode,who=M,body=null,params='',expect=200){const start=performance.now();const r=await handler(new Request('https://fixture.invalid/?mode='+mode+params,{method:body?'POST':'GET',headers:{Origin:'https://annaone.com.br',...(who?{Authorization:auth(who)}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));const j=await r.json();durations.push(performance.now()-start);assert.equal(r.status,expect,mode+' '+JSON.stringify(j));return j}
const policy=(action,expected_revision,institution_id=A)=>({institution_id,contract:C,action,expected_revision});
const cmd=(operation_id,enabled,expected_enabled,expected_revision,institution_id=A)=>({institution_id,contract:C,operation_id,enabled,expected_enabled,expected_revision});
test('complete isolated lifecycle: central identity, delegation, request, decision, native change, uncertain recovery, occurrence and revocation',async()=>{
 assert.equal((await call('governance_context',I)).authorized,false);
 await call('governance_master',T,null,'',403);await call('governance_master',null,null,'',401);
 assert.equal((await call('governance_master',M,null,'&institution_id='+A)).rows.length,6);
 assert.equal((await call('governance_master',M,policy('grant',0))).result.revision,1);
 assert.equal((await call('governance_context',I)).authorized,true);
 assert.equal((await call('governance_context',T)).authorized,false);
 await call('governance_institution',I,policy('request_activation',1,B),'',403);
 await call('governance_institution',I,policy('grant',1),'',403);
 assert.equal((await call('governance_institution',I,policy('request_activation',1))).result.request_state,'activation');
 await call('governance_master',M,policy('review',1),'',409);
 assert.equal((await call('governance_master',M,policy('review',2))).result.revision,3);
 assert.equal(writes,0);assert.equal(state.get(A).enabled,false);
 await call('governance_native_master',I,cmd(op,true,false,'0'),'',403);
 assert.equal((await call('governance_native_master',M,cmd(op,true,false,'0'))).status,'confirmed');
 assert.equal((await call('governance_native_master',M,cmd(op,true,false,'0'))).replayed,true);assert.equal(writes,1);
 fail=true;assert.equal((await call('governance_native_master',M,cmd(op2,false,true,'1'),'',409)).status,'uncertain');assert.equal(writes,2);assert.equal(state.get(A).enabled,true);
 const check={institution_id:A,operation_id:op2,review_id:rev};const review=await call('governance_review_master',M,check);assert.equal(review.result.outcome,'differs_from_requested');const event=review.result.event_id;assert.ok(event);
 assert.equal((await call('governance_review_master',M,check)).result.replayed,true);
 assert.equal((await call('governance_review_master',M,{...check,review_id:rev2})).result.event_id,event);assert.equal(writes,2);
 assert.equal((await q('select count(*)::int n from connect_events'))[0].n,1);
 await call('occurrences',I,{action:'open',event_id:event},'',403);
 const opened=await call('occurrences',M,{action:'open',event_id:event},'',201),id=opened.result.id;
 assert.equal((await call('occurrences',M,{action:'open',event_id:event},'',201)).result.created,false);
 const transition=(expected_status,next_status)=>({action:'transition',occurrence_id:id,expected_status,next_status,note:'Teste fictício'});
 await call('occurrences',M,transition('open','in_progress'));
 await call('occurrences',M,transition('open','resolved'),'',409);
 await call('occurrences',M,transition('in_progress','resolved'));
 await call('occurrences',M,transition('resolved','reopened'));
 await call('occurrences',M,transition('reopened','resolved'));
 const detail=await call('record_detail',M,null,'&kind=event&id='+event);assert.equal(detail.occurrence.status,'resolved');assert.equal(detail.actions.length,5);
 assert.equal((await call('governance_master',M,policy('revoke',3))).result.allowed,false);
 assert.equal((await call('governance_context',I)).authorized,false);
 await call('governance_institution',I,null,'&institution_id='+A,403);
 assert.equal(state.get(B).enabled,false);assert.equal((await q('select count(*)::int n from connect_governance_history'))[0].n,4);
 assert.equal((await q('select status from connect_native_commands where operation_id=$1',[op2]))[0].status,'uncertain');
 assert.equal((await q('select count(*)::int n from connect_occurrence_actions'))[0].n,5);
 console.log('E2E: '+durations.length+' requests to actual handler; '+requests+' isolated source calls; p95 '+durations.sort((a,b)=>a-b)[Math.ceil(durations.length*.95)-1].toFixed(1)+' ms (local fixture, not production)');
});
test.after(()=>db.close());
