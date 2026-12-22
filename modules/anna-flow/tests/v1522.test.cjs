'use strict';process.env.FLOW_ISSUE_KEY='test-only-idempotency-secret-0123456789';
const test=require('node:test'),assert=require('node:assert/strict'),digital=require('../digital-ticket-api'),qr=require('../digital-qr'),generator=require('qrcode-generator'),auth=require('../auth-api'),tenant=require('../tenant-api');
const jid='11111111-1111-4111-8111-111111111111',token='x'.repeat(43),send=(_,status,body)=>({status,body});
const req=(method,url,body,ip='test-local')=>({method,url,headers:{},socket:{remoteAddress:ip},async *[Symbol.asyncIterator](){if(body)yield JSON.stringify(body)}});
test('recurso desligado por padrão e política valida limites',async()=>{
 const db={query:async()=>({rows:[]})};assert.equal(await digital.issue(db,{id:1},{journeyId:jid}),null);
 assert.throws(()=>digital.normalizePolicy({enabled:false,print_qr:true,validity_minutes:360}),/inválida/);
 assert.throws(()=>digital.normalizePolicy({enabled:true,print_qr:false,validity_minutes:29}),/inválida/);
 assert.deepEqual(digital.normalizePolicy({enabled:true,print_qr:true,validity_minutes:360}),{enabled:true,print_qr:true,validity_minutes:360});
});
test('emissão gera tokens aleatórios, guarda somente hash e não cria outro atendimento',async()=>{
 const queries=[],db={query:async(s,p)=>{queries.push([s,p]);return s.startsWith('SELECT')?{rows:[{enabled:true,print_qr:true,validity_minutes:120}]}:{rows:[{expires_at:'2026-12-22T04:00:00Z'}]}}};
 const t={journeyId:jid,code:'P-1-001',priority:'preferencial'};
 const a=await digital.issue(db,{id:1,client_id:4},t),b=await digital.issue(db,{id:1,client_id:4},t);
 assert.match(a.token,/^[a-zA-Z0-9_-]{43}$/);assert.notEqual(a.token,b.token);assert.equal(a.printQr,true);
 const insert=queries.find(([s])=>s.startsWith('INSERT INTO flow_digital_tickets'));assert.equal(insert[1][0],jid);assert.equal(insert[1][5],digital.hash(a.token));assert.doesNotMatch(JSON.stringify(insert),new RegExp(a.token));
});
test('projeção pública lista eventos da jornada e não retorna identificadores internos ou dados de recepção',()=>{
 const ticket={code:'A-1-001',priority:'normal',expires_at:'2026-12-22',journey_id:jid,token_hash:'secret'};
 const event={kind:'transfer',occurred_at:'2026-12-22',institution:'Órgão B',unit_name:'Unidade B',service_name:'Serviço B',reason:'PRIVADO',actor_user_id:123,document:'123456',destination_name:'Guichê A'};
 const p=digital.project(ticket,[event,{...event,kind:'issue',institution:'Órgão A'}]);
 assert.equal(p.code,'A-1-001');assert.equal(p.status,'encaminhada');assert.equal(p.institution,'Órgão B');assert.equal(p.destination,null);
 assert.equal(p.timeline[0].kind,'issue');assert.doesNotMatch(JSON.stringify(p),/PRIVADO|actor_user_id|document|journey_id|token_hash|secret|123456/);
});
test('consulta pública usa token em POST, hash, expiração e revogação; acesso inválido é indistinguível',async()=>{
 let hit=0;const db={query:async(s,p)=>{if(s.startsWith('SELECT journey_id')){hit++;assert.equal(p[0],digital.hash(token));assert.match(s,/revoked_at IS NULL AND expires_at>now\(\)/);return {rowCount:0,rows:[]}}return {rows:[]}},release(){}};
 const pool={connect:async()=>db};
 assert.equal((await digital.publicLookup(req('GET','/api/digital-ticket'),{},{pool,send})).status,405);
 const bad=await digital.publicLookup(req('POST','/api/digital-ticket',{token:'bad'}),{},{pool,send}),expired=await digital.publicLookup(req('POST','/api/digital-ticket',{token}),{},{pool,send});
 assert.equal(hit,1);assert.equal(bad.status,404);assert.deepEqual(bad,expired);
});
test('consulta válida usa somente a jornada do token e uma única visão de dados, sem endpoints de emissão',async()=>{
 const calls=[],db={query:async(s,p)=>{calls.push([s,p]);if(s.startsWith('SELECT journey_id'))return {rowCount:1,rows:[{journey_id:jid,code:'A-1-001',priority:'normal',expires_at:'2026-12-22'}]};if(s.startsWith('SELECT e.kind'))return {rows:[{kind:'call',occurred_at:'2026-12-22',institution:'Cliente',unit_name:'Unidade',service_name:'Serviço',destination_name:'Guichê 1'}]};return {rows:[]}},release(){}};
 const out=await digital.publicLookup(req('POST','/api/digital-ticket',{token:'y'.repeat(43),journeyId:'tentativa'}),{},{pool:{connect:async()=>db},send});
 assert.equal(out.status,200);assert.equal(out.body.destination,'Guichê 1');assert.equal(out.body.status,'chamada');assert.deepEqual(calls.find(([s])=>s.startsWith('SELECT e.kind'))[1],[jid]);assert.equal(calls[0][0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(calls.at(-1)[0],'COMMIT');
});
test('limite é finito e se recupera após janela',()=>{
 const lim=digital.limiter(2,2,1000);assert.equal(lim('a',0),true);assert.equal(lim('a',0),true);assert.equal(lim('a',0),false);assert.equal(lim('b',0),true);assert.equal(lim('c',0),false);assert.equal(lim('c',1001),true)
});
test('administrador de outra unidade e atendente não acessam configurações de QR',async()=>{
 const orig=auth.session,adminOrig=auth.adminPageSession;try{auth.adminPageSession=async()=>null;auth.session=async()=>({role:'atendente',client_id:1,id:2});
 const pool={query:async()=>{throw Error('consulta indevida')}};
 assert.equal((await digital.settings(req('GET','/api/digital-ticket-settings?unit=8'),{},{pool,send})).status,403);
 auth.session=async()=>({role:'admin',client_id:1,id:2});assert.equal((await digital.settings(req('GET','/api/digital-ticket-settings?unit=8'),{},{pool:{query:async()=>({rowCount:0})},send})).status,403)
 }finally{auth.session=orig;auth.adminPageSession=adminOrig}
});
test('QR individual usa fragmento que não vai ao servidor; quiet zone e formatos térmicos preservados',()=>{
 const url=qr.url(token,'https://anna-flow-homologacao.onrender.com');assert.equal(new URL(url).pathname,'/digital-ticket.html');assert.equal(new URL(url).search,'');assert.equal(new URL(url).hash,'#'+token);
 const m=qr.matrix(url,generator);assert.ok(m.getModuleCount()>20);assert.equal(m.isDark(0,0),true);
 assert.throws(()=>qr.url('invalido','https://example.test'),/Token/);
 const fills=[],canvas={getContext:()=>({fillRect:(...a)=>fills.push(a)})};qr.draw(canvas,url,generator);assert.deepEqual(fills[0],[0,0,canvas.width,canvas.height]);assert.ok(fills.slice(1).every(([x,y])=>x>=32&&y>=32));
});
test('token da emissão nunca entra na fila nem na auditoria',async()=>{
 const original=auth.session;try{
 const user={id:5,client_id:2,role:'atendente'};auth.session=async()=>user;const calls=[];
 const state={queue:[],currents:{},history:[],noShows:[],counters:{}};
 const db={query:async(s,p)=>{calls.push([s,p]);if(s.startsWith('SELECT u.id,u.client_id'))return {rowCount:1,rows:[{id:8,client_id:2,name:'Unidade',institution_name:'Instituição'}]};if(s.startsWith('SELECT id,name,priority_enabled FROM flow_client_services'))return {rows:[{id:3,name:'Serviço'}]};if(s.startsWith('SELECT revision,state'))return {rows:[{revision:0,state}]};if(s.startsWith('SELECT name_mode'))return {rows:[]};if(s.startsWith('SELECT code FROM'))return {rows:[]};if(s.startsWith('SELECT enabled,print_qr'))return {rows:[{enabled:true,print_qr:true,validity_minutes:360}]};if(s.startsWith('INSERT INTO flow_digital_tickets'))return {rows:[{expires_at:'2026-12-23'}]};return {rowCount:1,rows:[]}},release(){}};
 const out=await tenant(req('POST','/api/tenant?unit=8',{type:'issue',requestId:require('node:crypto').randomUUID(),serviceId:3}),{},{pool:{query:async()=>({rowCount:1}),connect:async()=>db},send,auth:()=>false,deviceApi:{device:async()=>null}});
 assert.equal(out.status,200);const raw=out.body.result.digitalTicket.token;assert.match(raw,/^[a-zA-Z0-9_-]{43}$/);assert.doesNotMatch(JSON.stringify(calls),new RegExp(raw));assert.doesNotMatch(JSON.stringify(out.body.state),new RegExp(raw));assert.equal(calls.at(-1)[0],'COMMIT');assert.equal(state.queue.length,1);
 }finally{auth.session=original}
});
test('renovação administrativa substitui somente hash, expiração e invalida o anterior sem nova senha',async()=>{
 const orig=auth.session;try{auth.session=async()=>({role:'admin',client_id:1,id:2});const queries=[];
 const db={query:async(s,p)=>{queries.push([s,p]);if(s.startsWith('SELECT enabled'))return {rows:[{enabled:true,print_qr:true,validity_minutes:360}]};if(s.startsWith('UPDATE flow_digital_tickets'))return {rowCount:1,rows:[{code:'A-1-001',expires_at:'2026-12-23'}]};return {rowCount:1,rows:[]}},release(){}};
 const out=await digital.settings(req('POST','/api/digital-ticket-settings?unit=8',{action:'renew',journeyId:jid}),{},{pool:{query:async()=>({rowCount:1}),connect:async()=>db},send});assert.equal(out.status,200);assert.match(out.body.token,/^[a-zA-Z0-9_-]{43}$/);
 const update=queries.find(([s])=>s.startsWith('UPDATE flow_digital_tickets'));assert.deepEqual(update[1].slice(0,3),[jid,'8',1]);assert.equal(update[1][3],digital.hash(out.body.token));assert.doesNotMatch(JSON.stringify(queries),new RegExp(out.body.token));assert.equal(queries.at(-1)[0],'COMMIT')
 }finally{auth.session=orig}
});
test('leitor QR independente decodifica o link individual em quatro resoluções',()=>{
 const decode=require('jsqr'),crypto=require('node:crypto');
 for(const px of [128,192,288,432]){
  const url=qr.url(crypto.randomBytes(32).toString('base64url'),'https://anna-flow-homologacao.onrender.com'),m=qr.matrix(url,generator),side=m.getModuleCount()+8;
  const pixels=new Uint8ClampedArray(px*px*4).fill(255);
  for(let y=0;y<px;y++)for(let x=0;x<px;x++){const row=Math.floor(y*side/px)-4,col=Math.floor(x*side/px)-4;if(row>=0&&col>=0&&row<m.getModuleCount()&&col<m.getModuleCount()&&m.isDark(row,col)){const i=(y*px+x)*4;pixels[i]=pixels[i+1]=pixels[i+2]=0}}
  assert.equal(decode(pixels,px,px)?.data,url,'QR em '+px+'px');
 }
});
