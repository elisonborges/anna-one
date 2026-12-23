import {stripTypeScriptTypes} from 'node:module';import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
const db=new PGlite(),A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',actor='11111111-1111-4111-8111-111111111111',ticket='22222222-2222-4222-8222-222222222222';
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
create table health_monitor_checks(id bigint generated always as identity primary key,service_code text not null,checked_at timestamptz not null,healthy boolean not null,latency_ms int,details text,unique(checked_at,service_code));grant select on health_monitor_checks to service_role;
create table connect_events(id bigint generated always as identity primary key,occurred_at timestamptz default now(),source text check(source='connect'),event_type text check(event_type in ('integration_error')),severity text,summary text,context jsonb,actor_id uuid);
create table connect_occurrences(id bigint generated always as identity primary key,event_id bigint unique references connect_events(id),status text default 'open',created_at timestamptz default now(),updated_at timestamptz default now());
create table connect_occurrence_actions(id bigint generated always as identity primary key,occurrence_id bigint references connect_occurrences(id),old_status text,new_status text,note text,actor_id uuid);
grant select,insert on connect_events,connect_occurrences,connect_occurrence_actions to service_role;grant update on connect_occurrences to service_role;grant usage on all sequences in schema public to service_role;
insert into health_monitor_checks(service_code,checked_at,healthy,details) values ('anna_flow_public',now()-interval '5 min',false,'secret not propagated'),('anna_flow_public',now()-interval '65 min',false,'secret not propagated'),('agenda_portal',now()-interval '5 min',false,'secret'),('display_portal',now()-interval '5 min',false,'secret'),('display_portal',now()-interval '65 min',false,'secret'),('nexus_portal',now()-interval '181 min',false,'secret'),('nexus_portal',now()-interval '241 min',false,'secret');`);
await db.exec(await readFile(new URL('./connect-start-fixture.sql',import.meta.url),'utf8'));
for(const file of ['20261223204500_health_institution_watch.sql','20261223212000_health_incident_bridge.sql'])await db.exec(await readFile(new URL('./edge/migrations/'+file,import.meta.url),'utf8'));
// Current Connect transition function, read from production definition; isolated fixture only.
await db.exec(`CREATE FUNCTION public.connect_change_occurrence_v2(p_id bigint,p_status text,p_expected text,p_note text,p_actor uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,public AS $$
DECLARE v_old text;
BEGIN
 IF p_actor IS NULL THEN RAISE EXCEPTION 'actor_required' USING ERRCODE='P0001'; END IF;
 IF p_status IS NULL OR p_status NOT IN ('in_progress','resolved','reopened') OR p_expected IS NULL OR p_note IS NULL OR char_length(p_note)>240 THEN RAISE EXCEPTION 'invalid_transition' USING ERRCODE='P0001'; END IF;
 SELECT status INTO v_old FROM public.connect_occurrences WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'occurrence_not_found' USING ERRCODE='P0001'; END IF;
 IF v_old IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'status_conflict' USING ERRCODE='P0001'; END IF;
 IF NOT ((v_old='open' AND p_status IN ('in_progress','resolved')) OR (v_old='in_progress' AND p_status='resolved') OR (v_old='resolved' AND p_status='reopened') OR (v_old='reopened' AND p_status IN ('in_progress','resolved'))) THEN RAISE EXCEPTION 'invalid_transition' USING ERRCODE='P0001'; END IF;
 UPDATE public.connect_occurrences SET status=p_status,updated_at=now() WHERE id=p_id;
 INSERT INTO public.connect_occurrence_actions(occurrence_id,old_status,new_status,note,actor_id) VALUES(p_id,v_old,p_status,p_note,p_actor);
 RETURN jsonb_build_object('id',p_id,'old_status',v_old,'new_status',p_status);
END $$;`);
let handler,connect,profile='master',grants=[A,B],deskOrg=A,calls=0,deskReads=0;const tok='Bearer e30.'+Buffer.from(JSON.stringify({sub:actor})).toString('base64url')+'.x';
globalThis.Deno={serve:f=>handler=f,env:{get:k=>({SUPABASE_URL:'https://db.fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture'})[k]}};
const keys={
 health_institution_watch_state_v1:['p_org','p_include_unreleased'],
 health_institution_watch_update_v1:['p_org','p_code','p_revision','p_action','p_actor','p_role'],
 health_incident_list_v1:['p_org'],health_incident_policy_v1:['p_org','p_revision','p_enabled','p_actor'],
 health_incident_open_v1:['p_org','p_code','p_actor'],health_incident_link_v1:['p_org','p_id','p_ticket','p_number','p_actor'],
 connect_change_occurrence_v2:['p_id','p_status','p_expected','p_note','p_actor']
};
globalThis.fetch=async(input,opts={})=>{
 const u=new URL(input),body=opts.body?JSON.parse(opts.body):null;
 if(u.hostname.includes('anna-one-auditoria'))return u.pathname.endsWith('/authorize')?Response.json({admin_authorized:profile==='master'}):Response.json({authenticated:true,master:profile==='master',scope:'health-monitor-context-v1',institutions:grants.map(id=>({id,role:profile,name:'Org fictícia'}))});
 if(u.hostname==='anna-service-desk-api.elisonborg.workers.dev'){deskReads++;assert.equal(opts.method,'GET');assert.equal(opts.headers['X-Institution-Id'],A);if(u.pathname==='/v1/session')return Response.json({membership:{id:ticket,institution_id:deskOrg}});return Response.json(u.pathname==='/v1/tickets'?{tickets:[{id:ticket,ticket_number:'AO-26-FIXTURE',status:'open'}]}:{ticket:{id:ticket,ticket_number:'AO-26-FIXTURE',status:'open'}})}
 if(u.hostname!=='db.fixture.invalid')throw Error('unexpected external host');
 if(u.pathname.includes('/rpc/')){const name=u.pathname.split('/').at(-1),params=keys[name];assert.ok(params,name);try{const args=params.map(k=>body[k]),p=args.map((_,i)=>'$'+(i+1)).join(',');if(name.endsWith('_state_v1')||name.endsWith('_list_v1'))return Response.json((await db.query('select * from '+name+'('+p+')',args)).rows);return Response.json((await db.query('select '+name+'('+p+') result',args)).rows[0].result)}catch(e){return Response.json({message:e.message},{status:400})}}
 if(u.pathname.endsWith('/health_incident_institution_policy'))return Response.json((await db.query('select enabled,revision,changed_at from health_incident_institution_policy where institution_id=$1',[u.searchParams.get('institution_id').slice(3)])).rows);
 if(u.pathname.endsWith('/health_incident_bridge'))return Response.json((await db.query('select id from health_incident_bridge where institution_id=$1 and id=$2',[u.searchParams.get('institution_id').slice(3),Number(u.searchParams.get('id').slice(3))])).rows);
 return Response.json([]);
};
const src=await readFile(new URL('./edge/anna-health-monitor-api/index.ts',import.meta.url),'utf8');await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(src,{mode:'strip'})).toString('base64'));const health=handler;
const cs=(await readFile(new URL('../../connect/edge/anna-connect-institutions/index.ts',import.meta.url),'utf8')).replace('import postgres from "npm:postgres@3.4.7";','const postgres=()=>{throw Error("no external db")};');await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(cs,{mode:'strip'})).toString('base64'));connect=handler;
async function request(mode,org=A,body=null,code=200,to=health){calls++;const r=await to(new Request('https://fixture.invalid/?mode='+mode+(org?'&institution_id='+org:''),{method:body?'POST':'GET',headers:{Origin:'https://annaone.com.br',Authorization:tok,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));const j=await r.json();assert.equal(r.status,code,JSON.stringify(j));return j}
test('full Health Monitor → Connect → Service Desk → resolution/recovery, strict scope and idempotence',async()=>{
 assert.equal((await request('institution_watch')).data.length,15);
 await request('incidents',A,{action:'open',service_code:'anna_flow_public'},403);
 await request('incidents',A,{action:'policy',enabled:true,revision:0});
 for(const code of ['anna_flow_public','agenda_portal','nexus_portal']){await request('institution_watch',A,{action:'release',service_code:code,revision:0});await request('institution_watch',A,{action:'resume',service_code:code,revision:1})}
 profile='institution_admin';grants=[A];await request('incidents',B,null,403);
 await request('incidents',A,{action:'open',service_code:'agenda_portal'},409);
 await request('incidents',A,{action:'open',service_code:'nexus_portal'},409);
 const incident=await request('incidents',A,{action:'open',service_code:'anna_flow_public'});
 assert.equal(incident.status,'created');
 assert.equal((await request('incidents',A,{action:'open',service_code:'anna_flow_public'})).id,incident.id);
 deskOrg=B;await request('incident_ticket_candidates',A,null,403);deskOrg=A;
 assert.equal((await request('incident_ticket_candidates')).data[0].id,ticket);
 await request('incidents',A,{action:'link',incident_id:incident.id,ticket_id:ticket});
 await request('incidents',A,{action:'link',incident_id:incident.id,ticket_id:ticket});
 const scoped=(await request('incidents')).data[0];assert.equal(scoped.has_ticket,true);assert.equal(scoped.ticket_number,null);
 const transition={action:'transition',occurrence_id:incident.occurrence_id,expected_status:'open',next_status:'in_progress',note:'Exemplo fictício'};
 await request('occurrences',null,transition,403,connect);
 profile='master';grants=[A,B];await request('occurrences',null,transition,200,connect);
 await request('occurrences',null,{...transition,expected_status:'in_progress',next_status:'resolved'},200,connect);
 assert.equal((await request('incidents')).data[0].occurrence_status,'resolved');
 assert.equal((await request('incidents',A,{action:'open',service_code:'anna_flow_public'})).status,'existing');
 await db.exec("insert into health_monitor_checks(service_code,checked_at,healthy) values ('anna_flow_public',now()-interval '4 min',true)");
 await request('incidents',A,{action:'open',service_code:'anna_flow_public'},409);
 await db.exec("insert into health_monitor_checks(service_code,checked_at,healthy) values ('anna_flow_public',now()-interval '3 min',false),('anna_flow_public',now()-interval '2 min',false)");
 const newIncident=await request('incidents',A,{action:'open',service_code:'anna_flow_public'});assert.notEqual(newIncident.id,incident.id);
 await request('incidents',A,{action:'link',incident_id:newIncident.id,ticket_id:ticket},409);
 await request('incidents',A,{action:'policy',enabled:false,revision:1});
 await request('incidents',A,{action:'open',service_code:'anna_flow_public'},403);
 assert.equal((await request('incidents',B)).data.length,0);
 assert.equal((await db.query('select count(*)::int n from connect_events')).rows[0].n,2);
 assert.equal((await db.query('select count(*)::int n from connect_occurrence_actions')).rows[0].n,4);
 assert.equal((await db.query('select count(*)::int n from health_incident_bridge where ticket_id is not null')).rows[0].n,1);
 console.log('Integrated HTTP calls:',calls,'read-only Desk calls:',deskReads);
});
test.after(()=>db.close());
