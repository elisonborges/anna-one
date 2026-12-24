import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {formatDate,project,csvRows,mountAudit} from '../../app/master-audit-v1.1.mjs';
const item=(over={})=>({id:1,occurred_at:'2026-12-24T01:00:00Z',actor_email:'user@example.test',institution_name:'AnnA One',action:'institution.created',entity_type:'institution',entity_id:'fixture',details:{secret:'never export'},...over});
function fixture(fetcher,exporter=()=>{}){
 const dom=new JSDOM('<div><select id="audit-institution"><option value="">Todas</option></select><input id="audit-action"><button id="audit-search"></button><button id="audit-more"></button><button id="audit-export"></button><strong id="audit-count"></strong><strong id="audit-scope"></strong><p id="audit-status"></p><table><tbody id="audit-rows"></tbody></table></div>');
 const document=dom.window.document,api=mountAudit({document,worker:'https://test.invalid',getToken:async()=>'fixture',institutions:[{id:'org-a',name:'A'},{id:'org-b',name:'B'}],fetcher,exporter});
 return {dom,document,api,$:id=>document.getElementById(id)};
}
test('date uses Brazilian timezone even across midnight',()=>assert.match(formatDate(item().occurred_at),/23\/12\/2026.*22:00:00/));
test('projection excludes hidden details; uses text, not HTML',()=>{
 const r=project(item({action:'<script>bad</script>'}));assert.equal(r.length,5);assert.ok(r.includes('<script>bad</script>'));assert.doesNotMatch(JSON.stringify(r),/secret/);assert.throws(()=>project(item({occurred_at:null})));
});
test('CSV escapes separators, quotes, newline and spreadsheet formula injection',()=>{
 const v=csvRows([['=1+1','  +2','-1','@cmd','quoted;"x"'],['\t=bad','safe','new\nline','x','y']]);assert.match(v,/^\uFEFF/);assert.match(v,/"'=1\+1"/);assert.match(v,/"'  \+2"/);assert.match(v,/"'-1"/);assert.match(v,/"'@cmd"/);assert.match(v,/"quoted;""x"""/);assert.match(v,/"'\t=bad"/);
});
test('loaded page and cursor use frozen filters; CSV contains exactly loaded records',async()=>{
 let calls=[],exports=[];const f=fixture(async(u,o)=>{calls.push([new URL(u),o]);return Response.json({items:[item({entity_id:calls.length})],next_cursor:calls.length===1?'next-1':null})},s=>exports.push(s));
 f.$('audit-institution').value='org-a';f.$('audit-action').value='institution';await f.api.load();assert.equal(f.$('audit-count').textContent,'1');assert.equal(f.$('audit-more').hidden,false);await f.api.load(true);assert.equal(f.$('audit-count').textContent,'2');assert.equal(calls[1][0].searchParams.get('before'),'next-1');assert.equal(calls[1][0].searchParams.get('institution_id'),'org-a');assert.equal(calls[1][0].searchParams.get('action'),'institution');assert.equal(calls[0][1].headers.Authorization,'Bearer fixture');f.api.exportCurrent();assert.ok(exports[0].includes('institution · 1'));assert.ok(exports[0].includes('institution · 2'));assert.doesNotMatch(exports[0],/secret|fixture/);f.dom.window.close();
});
test('changing a filter during an in-flight response discards stale records and cursor',async()=>{
 let release;const f=fixture(()=>new Promise(r=>{release=r}));const pending=f.api.load();await new Promise(r=>setImmediate(r));f.$('audit-institution').value='org-b';f.$('audit-institution').dispatchEvent(new f.dom.window.Event('change'));release(Response.json({items:[item()],next_cursor:'old'}));await pending;assert.equal(f.$('audit-count').textContent,'0');assert.equal(f.$('audit-rows').children.length,0);assert.ok(f.$('audit-more').hidden);assert.ok(f.$('audit-export').disabled);f.dom.window.close();
});
test('authorization loss on next page clears previously rendered records',async()=>{
 let n=0;const f=fixture(async()=>++n===1?Response.json({items:[item()],next_cursor:'one'}):Response.json({error:'secret'}, {status:403}));await f.api.load();await f.api.load(true);assert.equal(f.$('audit-count').textContent,'0');assert.match(f.$('audit-status').textContent,/autorização Master/);assert.doesNotMatch(f.$('audit-status').textContent,/secret/);assert.ok(f.$('audit-export').disabled);f.dom.window.close();
});
test('cursor replay fails closed and avoids duplicate append',async()=>{
 const f=fixture(async()=>Response.json({items:[item()],next_cursor:'one'}));await f.api.load();await f.api.load(true);assert.equal(f.$('audit-count').textContent,'0');assert.match(f.$('audit-status').textContent,/Cursor repetido/);assert.ok(f.$('audit-more').hidden);f.dom.window.close();
});
test('empty response is explicit; export is unavailable',async()=>{
 const f=fixture(async()=>Response.json({items:[],next_cursor:null}));await f.api.load();assert.match(f.$('audit-rows').textContent,/Nenhum evento/);assert.ok(f.$('audit-export').disabled);f.dom.window.close();
});
test('HTML-looking event remains text in DOM; no execution or details',async()=>{
 const f=fixture(async()=>Response.json({items:[item({action:'<img src=x onerror=alert(1)>'})],next_cursor:null}));await f.api.load();assert.equal(f.$('audit-rows').querySelector('img'),null);assert.match(f.$('audit-rows').textContent,/<img/);assert.doesNotMatch(f.$('audit-rows').textContent,/secret/);f.dom.window.close();
});
test('append-only database migration: preserves records, insert, read, foreign key behavior and blocks direct updates/deletes/truncate',async()=>{
 const db=new PGlite();try{
  await db.exec("CREATE SCHEMA anna_audit; CREATE TABLE institutions(id uuid primary key); CREATE TABLE app_users(id uuid primary key); CREATE TABLE anna_audit.audit_logs(id bigint generated always as identity primary key,occurred_at timestamptz not null default now(),actor_user_id uuid REFERENCES app_users(id) ON DELETE RESTRICT,institution_id uuid REFERENCES institutions(id) ON DELETE SET NULL,action text not null,entity_type text not null,entity_id text,details jsonb not null DEFAULT '{}'::jsonb,request_id text); INSERT INTO institutions VALUES('11111111-1111-4111-8111-111111111111'); INSERT INTO app_users VALUES('22222222-2222-4222-8222-222222222222'); INSERT INTO anna_audit.audit_logs(institution_id,actor_user_id,action,entity_type) VALUES('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','created','institution')");
  const before=(await db.query('SELECT * FROM anna_audit.audit_logs')).rows;
  await db.exec(readFileSync(new URL('./001_append_only.sql',import.meta.url),'utf8'));assert.deepEqual((await db.query('SELECT * FROM anna_audit.audit_logs')).rows,before);
  for(const sql of ["UPDATE anna_audit.audit_logs SET action='changed'","UPDATE anna_audit.audit_logs SET institution_id=NULL","DELETE FROM anna_audit.audit_logs","TRUNCATE anna_audit.audit_logs"]){await assert.rejects(db.exec(sql),e=>e.code==='55000');assert.deepEqual((await db.query('SELECT * FROM anna_audit.audit_logs')).rows,before)}
  await db.exec("INSERT INTO anna_audit.audit_logs(action,entity_type) VALUES('changed','module')");assert.equal((await db.query('SELECT count(*)::int AS n FROM anna_audit.audit_logs')).rows[0].n,2);
  await assert.rejects(db.exec("DELETE FROM app_users"),e=>['23503','23001'].includes(e.code));await db.exec("DELETE FROM institutions");const historical=(await db.query("SELECT * FROM anna_audit.audit_logs WHERE id=1")).rows[0];assert.equal(historical.institution_id,null);assert.equal(historical.action,before[0].action);assert.deepEqual({...historical,institution_id:before[0].institution_id},before[0]);
 }finally{await db.close()}
});
