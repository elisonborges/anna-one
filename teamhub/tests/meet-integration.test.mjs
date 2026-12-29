import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {meetIntegration,meetTaskInput} from '../meet-integration.mjs';
const pilot='2a17b944-5d32-426a-b73d-8ae2a870db86',org=randomUUID(),project=randomUUID(),actor='subject',request=randomUUID();
const task={request_id:request,project_id:project,title:'Decisão QA',description:'Detalhe literal',priority:'high',due_at:null};
test('Meet task strict schema, safe text, dates and no assignment or institution provided by client',()=>{
 const check=d=>{if(d!==null)throw Error('date')};assert.deepEqual(meetTaskInput(task,check),task);
 for(const d of [{...task,organization_id:org},{...task,assignee_subject:'other'},{...task,title:' x'},{...task,description:'x'.repeat(1201)},{...task,priority:'urgent'},{...task,due_at:'bad'}])assert.throws(()=>meetTaskInput(d,check));
});
test('dedicated server contract scopes exact pilot, manager/admin roles, atomic task and audit, idempotent reuse',async()=>{
 let role='admin',scope=pilot,called=0,insert=true,existing=true;
 const invoke=(p,method,headers={authorization:'Bearer a.b.c'})=>meetIntegration({req:{method,headers},url:new URL('https://nexus.annaone.com.br/api/integrations/v1/meet/'+p),
 authorize:async()=>({meetAuthorized:true,identity:{subject:actor},context:{master:true,institutions:[{institution_id:scope}]}}),workspaceList:async()=>[{id:org,master_institution_id:pilot,workspace_ready:true}],membership:async()=>role,readJson:async()=>task,checkDueDate:()=>{},
 sql:async(s,...args)=>{called++;const str=s.join('?');assert.ok(args.includes(org));
  if(str.startsWith('SELECT id,name')){assert.ok(str.includes("card_type='project'")&&str.includes("completion_status='active'"));return [{id:project,name:'Projeto QA'}]}
  if(str.startsWith('WITH allowed')){assert.ok(str.includes('ON CONFLICT(id) DO NOTHING'));assert.ok(str.includes('INSERT INTO teamhub.activities')&&str.includes('INSERT INTO teamhub.task_updates'));return insert?[{id:request}]:[]}
  assert.ok(str.includes('t.created_by_subject')&&str.includes('t.due_at IS NOT DISTINCT FROM'));return existing?[{id:request}]:[];
 }});
 assert.equal((await invoke('projects','GET')).body.projects[0].id,project);
 assert.equal((await invoke('tasks','POST')).status,201);insert=false;assert.equal((await invoke('tasks','POST')).body.reused,true);existing=false;await assert.rejects(invoke('tasks','POST'),e=>e.status===409);
 const n=called;role='member';await assert.rejects(invoke('projects','GET'),e=>e.status===403);assert.equal(called,n);role='admin';scope=randomUUID();await assert.rejects(invoke('tasks','POST'),e=>e.status===403);assert.equal(called,n);scope=pilot;
 await assert.rejects(invoke('tasks','POST',{authorization:'Bearer a.b.c',origin:'https://meet.annaone.com.br'}),e=>e.status===403);await assert.rejects(invoke('tasks','POST',{authorization:'Bearer a.b.c',cookie:'x'}),e=>e.status===403);assert.equal(called,n);
});
