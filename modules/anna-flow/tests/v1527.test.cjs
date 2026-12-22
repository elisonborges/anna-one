'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),core=require('../workflow-core'),api=require('../workflow-api'),auth=require('../auth-api');
const jid='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',staff={id:5,role:'atendente',client_id:2},admin={id:9,role:'admin',client_id:2};
const node=(serviceId,required=true,role='equipe')=>({serviceId,required,role,deadlineMinutes:30});
const edge=(from,to,outcome='sempre',approval=false)=>({from,to,outcome,approval});
const base={name:'Fluxo de atendimento',startServiceId:1,nodes:[node(1),node(2),node(3)],edges:[edge(1,2),edge(2,3)]};
const branching={name:'Fluxo condicionado',startServiceId:1,nodes:[node(1),node(2,false),node(3)],edges:[edge(1,2,'pendencia'),edge(1,3,'aprovado',true),edge(2,3)]};
const def=core.validateDefinition(branching,[1,2,3]);
test('validação permite etapa opcional e resultado condicionado com aprovação',()=>{
 assert.deepEqual(core.validateDefinition(base,[1,2,3]),base);assert.deepEqual(def,branching);
 assert.equal(core.transitionRule(def,1,3,'aprovado').approval,true);assert.equal(core.transitionRule(def,1,3,'pendencia'),null)
});
test('rejeita ciclo, etapa desconectada, destino desativado, duplicidade e início não obrigatório',()=>{
 for(const [d,allowed] of [[{...base,edges:[...base.edges,edge(3,1)]},[1,2,3]],[{...base,edges:[edge(1,2)]},[1,2,3]],[base,[1,2]],[{...base,nodes:[node(1),node(1),node(3)]},[1,2,3]],[{...base,nodes:[node(1,false),node(2),node(3)]},[1,2,3]],[{...base,edges:[...base.edges,edge(1,2)]},[1,2,3]]])assert.throws(()=>core.validateDefinition(d,allowed),/ciclo|alcançáveis|inválida|repetida|obrigatória/i)
});
test('etapa obrigatória não pode ser ignorada por nenhum caminho até terminal',()=>{
 assert.throws(()=>core.validateDefinition({...branching,nodes:[node(1),node(2),node(3)]},[1,2,3]),/obrigatória/);
 assert.throws(()=>core.validateDefinition({...base,edges:[...base.edges,edge(1,3,'alternativa')]},[1,2,3]),/obrigatória/);
});
function fixture({definition=def,current=1,status='running',approval=false,active=true}={}){
 const logs=[],run={journey_id:jid,unit_id:4,start_service_id:1,current_service_id:current,version_id:42,version:1,name:definition.name,definition,status,entered_at:new Date()},events=[];
 const db={query:async(s,p=[])=>{logs.push([s,p]);
 if(s.startsWith('SELECT r.*,v.version'))return {rows:active?[run]:[],rowCount:active?1:0};
 if(s.startsWith('SELECT v.id,v.definition'))return {rows:active?[{id:42,definition}]:[],rowCount:active?1:0};
 if(s.startsWith('SELECT id FROM flow_client_services'))return {rows:definition.nodes.map(x=>({id:x.serviceId})),rowCount:definition.nodes.length};
 if(s.startsWith('UPDATE flow_workflow_approvals')){const ok=approval;approval=false;return {rows:ok?[{journey_id:jid}]:[],rowCount:ok?1:0}}
 if(s.startsWith('UPDATE flow_workflow_runs SET current_service_id'))run.current_service_id=p[1];
 if(s.startsWith("UPDATE flow_workflow_runs SET status='finished'"))run.status='finished';
 if(s.startsWith("UPDATE flow_workflow_runs SET status='cancelled'")){if(run.status!=='running')return {rows:[],rowCount:0};run.status='cancelled';return {rows:[{current_service_id:run.current_service_id}],rowCount:1}}
 if(s.startsWith('INSERT INTO flow_workflow_events'))events.push(p);
 return {rowCount:1,rows:[]}}};return {db,run,events,logs}
}
test('emissão sem fluxo ativo não altera jornada, nova emissão fixa a versão e registra início',async()=>{
 const off=fixture({active:false});assert.equal(await core.pin(off.db,{id:4},{journeyId:jid,serviceId:1},staff),null);
 const f=fixture();assert.equal(await core.pin(f.db,{id:4},{journeyId:jid,serviceId:1},staff),42);assert.ok(f.logs.some(([q,p])=>q.startsWith('INSERT INTO flow_workflow_runs')&&p[3]===42));assert.equal(f.events[0][1],'start')
});
test('impede emissão em versão que referencia serviço inativo',async()=>{
 const db={query:async s=>s.startsWith('SELECT v.id')?{rows:[{id:9,definition:def}]}:{rows:[{id:1}]}};
 await assert.rejects(core.pin(db,{id:4},{journeyId:jid,serviceId:1},staff),/inativo/)
});
test('transição precisa corresponder a resultado, etapa e unidade versionados',async()=>{
 const f=fixture(),t={journeyId:jid,serviceId:1};
 await assert.rejects(core.transition(f.db,4,t,3,'pendencia',staff),/não prevista/);
 await assert.rejects(core.transition(f.db,8,t,2,'pendencia',staff),/não corresponde/);
 assert.equal((await core.transition(f.db,4,t,2,'pendencia',staff)).to,2);assert.equal(f.run.current_service_id,2);assert.equal(f.events[0][1],'transition');
});
test('aprovação administrativa explícita é consumida uma vez, inclusive para operador admin',async()=>{
 const t={journeyId:jid,serviceId:1},f=fixture();await assert.rejects(core.transition(f.db,4,t,3,'aprovado',staff),/aguarda aprovação/);await assert.rejects(core.transition(f.db,4,t,3,'aprovado',admin),/aguarda aprovação/);
 const ok=fixture({approval:true});assert.equal((await core.transition(ok.db,4,t,3,'aprovado',staff)).to,3);assert.ok(ok.logs.some(([s])=>s.startsWith('UPDATE flow_workflow_approvals')&&s.includes('used_at IS NULL')));assert.equal(ok.events.length,1)
});
test('não conclui antes da etapa terminal, conclusão preserva trilha',async()=>{
 const early=fixture();await assert.rejects(core.finish(early.db,4,{journeyId:jid,serviceId:1},staff),/etapas pendentes/);
 const f=fixture({current:3});await core.finish(f.db,4,{journeyId:jid,serviceId:3},staff);assert.equal(f.run.status,'finished');assert.equal(f.events[0][1],'finish')
});
test('perfil de etapa verificável, papéis não autorizados não chamam',async()=>{
 const d={...base,nodes:[node(1,true,'atendente'),node(2),node(3)]},f=fixture({definition:d});
 await assert.rejects(core.checkServingRole(f.db,{journeyId:jid,serviceId:1},admin),/Perfil/);await core.checkServingRole(f.db,{journeyId:jid,serviceId:1},staff)
});
test('fluxo local não permite cruzar órgão sem exceção, jornadas legadas mantidas',async()=>{
 const f=fixture();await assert.rejects(core.assertCrossAllowed(f.db,jid),/Fluxo local ativo/);
 await core.assertCrossAllowed(fixture({status:'exception'}).db,jid);await core.assertCrossAllowed(fixture({active:false}).db,jid)
});
test('cancelamento público registra encerramento do fluxo, sem afetar exceções históricas',async()=>{
 const f=fixture();await core.cancel(f.db,jid);assert.equal(f.run.status,'cancelled');assert.equal(f.events[0][1],'cancel');
 const g=fixture({status:'exception'});await core.cancel(g.db,jid);assert.equal(g.run.status,'exception');assert.equal(g.events.length,0)
});
test('pausa vigente impede nova chamada, expirada ou ausente libera',async()=>{
 await assert.rejects(core.assertDeskAvailable({query:async()=>({rowCount:1,rows:[{one:1}]})},4,6),/Guichê em pausa/);await core.assertDeskAvailable({query:async(s,p)=>{assert.deepEqual(p,[4,6]);assert.match(s,/expires_at>now\(\)/);return {rowCount:0,rows:[]}}},4,6)
});
test('redistribuição não muda senha, jornada, prioridade nem outra fila; entra ao final',()=>{
 const t={journeyId:jid,code:'P-1-001',priority:'preferencial',serviceId:1},second={journeyId:other,code:'A-2-001',priority:'normal',serviceId:2},state={queue:[t,second],currents:{}};
 const {moved}=api.moveWaiting(state,jid,2,new Date('2026-12-22T00:00Z'));assert.equal(moved.journeyId,jid);assert.equal(moved.priority,'preferencial');assert.equal(moved.code,t.code);assert.equal(moved.serviceId,2);assert.deepEqual(state.queue,[second,moved]);assert.equal(moved.transfers[0].redistribution,true);
 assert.throws(()=>api.moveWaiting({queue:[{...t,centerHandoff:{requiresAcceptance:true,accepted:false}}]},jid,2),/aceite/);
 assert.throws(()=>api.moveWaiting({queue:[]},jid,2),/não está aguardando/);
});
const req=(url,body=null,method=body?'POST':'GET')=>({method,url,headers:{},async *[Symbol.asyncIterator](){if(body)yield JSON.stringify(body)}}),send=(_,status,body)=>({status,body}),deviceApi={device:async()=>null};
test('painel de fluxo exige sessão, escopo de unidade e administrador para publicar',async()=>{
 const old=auth.session,orig=auth.adminPageSession;try{auth.session=async()=>null;auth.adminPageSession=async()=>null;
 let r=await api.handle(req('/api/workflows?unit=4'),{},{pool:{query(){throw Error('indevido')}},send,deviceApi});assert.equal(r.status,403);
 auth.session=async()=>staff;r=await api.handle(req('/api/workflows?unit=4',{action:'publish',definition:base}),{},{pool:{query:async()=>({rowCount:1})},send,deviceApi});assert.equal(r.status,403);
 auth.session=async()=>admin;r=await api.handle(req('/api/workflows?unit=9'),{},{pool:{query:async()=>({rowCount:0})},send,deviceApi});assert.equal(r.status,403);
 }finally{auth.session=old;auth.adminPageSession=orig}
});
test('publicação fixa versão nova sob trava e ativa somente serviço inicial',async()=>{
 const old=auth.session,orig=auth.adminPageSession;auth.session=async()=>admin;auth.adminPageSession=async()=>null;const logs=[];
 const db={query:async(s,p=[])=>{logs.push([s,p]);if(s.startsWith('SELECT id,name FROM flow_client_services'))return {rowCount:3,rows:[{id:1},{id:2},{id:3}]};if(s.startsWith('SELECT id FROM flow_client_services'))return {rowCount:3,rows:[{id:1},{id:2},{id:3}]};if(s.startsWith('SELECT COALESCE(max(version)'))return {rows:[{next:2}]};if(s.startsWith('INSERT INTO flow_workflow_versions'))return {rows:[{id:43,version:2}]};return {rowCount:1,rows:[]}},release(){}};
 try{const r=await api.handle(req('/api/workflows?unit=4',{action:'publish',definition:base}),{},{pool:{query:db.query,connect:async()=>db},send,deviceApi});assert.equal(r.status,200);assert.equal(r.body.version,2);assert.ok(logs.some(([s])=>s.startsWith('SELECT id FROM flow_client_services')&&s.includes('ORDER BY id FOR UPDATE')));assert.ok(logs.some(([s,p])=>s.startsWith('INSERT INTO flow_workflow_active')&&String(p[1])==='1'&&p[2]===43));assert.equal(logs.at(-1)[0],'COMMIT')}finally{auth.session=old;auth.adminPageSession=orig}
});
test('controle de pausa impede pausar guichê com atendimento e exige vínculo do terminal',async()=>{
 const old=auth.session,orig=auth.adminPageSession;auth.session=async()=>staff;auth.adminPageSession=async()=>null;
 const db={query:async(s)=>s.startsWith('SELECT revision,state')?{rowCount:1,rows:[{state:{currents:{6:{journeyId:jid}},queue:[]}}]}:{rowCount:1,rows:[]},release(){}},pool={query:db.query,connect:async()=>db};
 try{const r=await api.handle(req('/api/workflows?unit=4',{action:'pause',destinationId:6,reason:'intervalo',minutes:10}),{},{pool,send,deviceApi});assert.equal(r.status,409);
 const q=await api.handle(req('/api/workflows?unit=4',{action:'pause',destinationId:6,reason:'intervalo',minutes:10}),{},{pool,send,deviceApi:{device:async()=>({kind:'terminal',unit_id:4,destination_id:7})}});assert.equal(q.status,403)
 }finally{auth.session=old;auth.adminPageSession=orig}
});
