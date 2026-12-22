// Test-only preload. Never contacts Neon or Cloudflare; all identities fictional.
import {decodeJwt} from 'jose';
import {createHash} from 'node:crypto';
const original=globalThis.fetch;
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',c='00000000-0000-4000-8000-000000000003';
const oa='10000000-0000-4000-8000-000000000001',ob='10000000-0000-4000-8000-000000000002',oc='10000000-0000-4000-8000-000000000003';
const member='20000000-0000-4000-8000-000000000001',master='20000000-0000-4000-8000-000000000002';
const revoked='20000000-0000-4000-8000-000000000003',newMember='20000000-0000-4000-8000-000000000004';
const cardB='40000000-0000-4000-8000-000000000002',scheduleTask='60000000-0000-4000-8000-000000000001';
const hash=email=>createHash('sha256').update(email).digest('hex');
const directoryRows=[{user_id:member,role:'manager',email:'staff@example.test',display_name:'Staff',email_hash:hash('staff@example.test')},{user_id:newMember,role:'teacher',email:'new@example.test',display_name:'New',email_hash:hash('new@example.test')}];
let createdNotice=false;const cardId='40000000-0000-4000-8000-000000000001',noticeId='50000000-0000-4000-8000-000000000001';
const orgs=[{id:oa,name:'Alpha',display_name:'Alpha',logo_url:'',master_institution_id:a,module_enabled:true},{id:ob,name:'Beta',display_name:'Beta',logo_url:'',master_institution_id:b,module_enabled:true},{id:oc,name:'Forbidden',display_name:'Forbidden',logo_url:'',master_institution_id:c,module_enabled:true}];
const scope=[{institution_id:a,name:'Alpha',role:'manager'},{institution_id:b,name:'Beta',role:'teacher'},{institution_id:c,name:'Forbidden',role:'master'}];
function result(rows){const keys=Object.keys(rows[0]||{});return Response.json({fields:keys.map(k=>({name:k,dataTypeID:typeof rows[0][k]==='boolean'?16:typeof rows[0][k]==='number'?23:25})),rows:rows.map(r=>keys.map(k=>r[k]===null||r[k]===undefined?null:String(r[k]))),rowCount:rows.length,command:'SELECT'})}
globalThis.fetch=async(input,options)=>{
 const url=String(input instanceof URL?input.href:typeof input==='string'?input:input.url);
 if(url==='https://no-auth.invalid/jwks')return Response.json({keys:[JSON.parse(process.env.NEXUS_TEST_JWK)]});
 if(url.includes('/v1/nexus/context')){
  const auth=new Headers(options.headers).get('Authorization'),who=decodeJwt(auth.split(' ')[1]).sub;
  if(who!==member&&who!==master)return Response.json({error:'unverified'},{status:403});
  return Response.json({scope:'nexus-context-v1',authenticated:true,user_id:who,master:who===master,email:'synthetic@example.test',display_name:'Synthetic',institutions:who===master?scope.map(x=>({...x,role:'master'})):scope.slice(0,2)})
 }
 if(url.includes('/v1/nexus/directory')){
  if(new Headers(options.headers).get('Authorization')!=='NexusService ns_'+'a'.repeat(64))return Response.json({error:'denied'},{status:401});
  const b=JSON.parse(options.body);let members=b.institutionId===a?directoryRows:[];
  if(b.mode==='check')members=members.filter(x=>b.subjects.includes(x.user_id)).map(({email,display_name,...rest})=>createdNotice&&rest.user_id===member?{...rest,email_hash:hash('changed@example.test')}:rest);
  if(b.mode==='lookup')members=members.filter(x=>x.email===b.email).map(({email,display_name,...rest})=>rest);
  return Response.json({scope:'nexus-directory-v1',institution_id:b.institutionId,members,hasMore:false,nextCursor:null});
 }
 if(url==='https://api.invalid/sql'){
  const {query,params}=JSON.parse(options.body);
  const subject=params.find(x=>x===member||x===master);
  if(query.includes('SELECT id,name,card_type,completion_status,(paused_at IS NOT NULL) AS paused')){if(!query.includes("card_type='project'")||!query.includes('organization_id='))throw Error('Unscoped integration');return result(params.includes(oa)?[{id:cardId,name:'Synthetic project',card_type:'project',completion_status:'active',paused:false}]:[])}
  if(query.includes("to_regclass('teamhub.organizations') IS NOT NULL"))return result([{ready:true}]);
  if(query.includes('SELECT p.id FROM teamhub.projects p WHERE'))return result([{id:params.includes(oa)?cardId:cardB}]);
  if(query.includes('SELECT 1 FROM teamhub.projects')&&query.includes('archived_at IS NULL')){
   const match=(params.includes(oa)&&params.includes(cardId))||(params.includes(ob)&&params.includes(cardB));return result(match?[{id:1}]:[]);
  }
  if(query.includes('FROM teamhub.project_templates')&&query.includes('jsonb_array_length(task_specs)'))return result([]);
  if(query.includes('FROM teamhub.task_recurrences r')&&query.includes('recurrence_occurrences'))return result([]);
  if(query.includes('SELECT pr.id AS project_id,pr.name AS project_name')){
   if(params.includes('40000000-0000-4000-8000-000000000002'))return result([]);
   return result([{project_id:cardId,project_name:'Projeto sintético',card_type:'project',project_created_at:'2026-12-01',completion_status:'active',total_tasks:1,done_tasks:0,project_pending_seconds:0,project_pauses:0}]);
  }
  if(query.includes('FROM teamhub.memberships m LEFT JOIN teamhub.member_profiles pr')&&query.includes('COALESCE(NULLIF(pr.display_name'))return result([]);
  if(query.includes("SELECT COALESCE(NULLIF(display_name,''),name) AS name FROM teamhub.organizations"))return result([{name:'Alpha'}]);
  if(query.includes("SELECT 'task' AS kind")||query.includes("SELECT 'subtask' AS kind")||query.includes('SELECT DISTINCT pm.auth_subject FROM teamhub.project_members')||query.includes('LEFT JOIN teamhub.member_capacity c'))return result([]);
  if(query.includes('SELECT id,card_type,completion_status,paused_at FROM teamhub.projects'))return result([{id:params.includes(oa)?cardId:cardB,card_type:'project',completion_status:'active',paused_at:null}]);
  if(query.includes('SELECT id,title,status,due_at FROM teamhub.tasks'))return result([{id:scheduleTask,title:'Scheduled task',status:'todo',due_at:null}]);
  if(query.includes('SELECT revision,plan FROM teamhub.project_schedules'))return result([]);
  if(query.includes('WITH eligible AS')&&query.includes('teamhub.project_schedules'))return result([{revision:1}]);
  if(query.includes('SELECT id,name,access_mode,card_type FROM teamhub.projects'))return result([{id:cardId,name:'Synthetic card',access_mode:'restricted',card_type:'project'}]);
  if(query.includes('SELECT m.auth_subject,m.active FROM teamhub.memberships m JOIN teamhub.member_profiles'))return result([{auth_subject:params.includes('revoked@example.test')?revoked:member,active:true}]);
  if(query.includes('INSERT INTO teamhub.project_members'))return result([{auth_subject:member}]);
  if(query.includes('INSERT INTO teamhub.notifications'))return result([]);
  if(query.includes('INSERT INTO teamhub.card_email_notices')){createdNotice=true;return result([{id:noticeId,assignment_count:1}])}
  if(query.includes('SELECT name FROM teamhub.organizations'))return result([{name:'Alpha'}]);
  if(query.includes('SELECT n.recipient_subject,n.recipient_email,n.assignment_count'))return result([{recipient_subject:member,recipient_email:'staff@example.test',assignment_count:1}]);
  if(query.includes('UPDATE teamhub.card_email_notices'))return result([]);
  if(query.includes('SELECT master_institution_id,module_enabled FROM teamhub.organizations')){
   const org=orgs.find(x=>params.includes(x.id));return result(org?[{master_institution_id:org.master_institution_id,module_enabled:true}]:[])
  }
  if(query.includes('SELECT m.auth_subject,m.role,m.active,'))return result([{auth_subject:member,role:'admin',active:true,display_name:'Staff',email:'staff@example.test'},{auth_subject:revoked,role:'member',active:true,display_name:'Revoked',email:'revoked@example.test'}]);
  if(query.includes("portal.roster.synced"))return result([{created:1,synchronized:2,authorized:2}]);
  if(query.includes('SELECT role,active FROM teamhub.memberships')&&params.includes(revoked))return result([{role:'member',active:true}]);
  if(query.includes('SELECT role,active FROM teamhub.memberships')&&params.includes(member))return result([{role:params.includes(oa)?'manager':'admin',active:true}]);
  if(query.includes('SELECT i.id,i.email,i.role FROM teamhub.invitations'))return result([{id:'30000000-0000-4000-8000-000000000001',email:'revoked@example.test',role:'member'}]);
  if(query.includes('SELECT organization_id,project_id,invited_by_subject,email,role FROM teamhub.invitations'))return result([{organization_id:oa,project_id:null,invited_by_subject:revoked,email:'revoked@example.test',role:'member'}]);
  if(query.includes('o.master_institution_id,o.module_enabled,m.role,m.active')){
   const org=orgs.find(x=>params.includes(x.id));return result(org?[{master_institution_id:org.master_institution_id,module_enabled:true,role:subject===master?null:org.id===oa?'manager':'admin',active:subject===master?null:true}]:[])
  }
  if(query.includes('m.role AS local_role')){
   return result(orgs.map(o=>({...o,local_role:subject===master?null:o.id===oa?'manager':'admin',active:subject===master?null:true})))
  }
  if(query.includes('WHERE master_institution_id=')){const org=orgs.find(x=>params.includes(x.master_institution_id));return result(org?[org]:[])}
  if(query.includes('SELECT role,active FROM teamhub.memberships'))return result(subject===master?[]:[{role:params.includes(oa)?'manager':'admin',active:true}]);
  if(query.includes('SELECT')&&query.includes('teamhub.projects'))return result([]);
  return Response.json({message:'Unrecognized fake SQL '+query.slice(0,80)},{status:400})
 }
 // Any unrecognized destination is fail-closed; only local test process may be used.
 if(url.startsWith('http://127.0.0.1:'))return original(input,options);
 throw Error('Test rejected external request')
}
