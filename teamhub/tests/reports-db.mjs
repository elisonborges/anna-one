import assert from 'node:assert/strict';import {readFile,writeFile} from 'node:fs/promises';import {handleManagerReports} from '../reports-api.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite'),pg=new PGlite();
const o='10000000-0000-4000-8000-000000000001',o2='10000000-0000-4000-8000-000000000002',p='20000000-0000-4000-8000-000000000001',p2='20000000-0000-4000-8000-000000000002',p3='20000000-0000-4000-8000-000000000003',prod='20000000-0000-4000-8000-000000000004';
const read=file=>readFile(new URL('../'+file,import.meta.url),'utf8');
await pg.exec(await read('schema.sql'));
await pg.exec("ALTER TABLE teamhub.projects ADD COLUMN manager_subject text; CREATE TABLE teamhub.invitations(id uuid PRIMARY KEY,organization_id uuid); CREATE TABLE teamhub.member_profiles(auth_subject text PRIMARY KEY,display_name text,email text)");
for(const file of ['0014-treatment.sql','0019-brand-and-assignees.sql','0020-pauses-and-lifecycle.sql','0022-subtasks.sql','0023-subtask-members-notifications.sql','0027-project-approvals.sql','0035-production-cards.sql','0039-production-blockers.sql','0042-team-capacity.sql','0043-production-quality.sql'])await pg.exec(await read('migrations/'+file));
await pg.query("INSERT INTO teamhub.organizations(id,name,slug) VALUES($1,'Instituição A','a'),($2,'Privada B','b')",[o,o2]);
await pg.query("INSERT INTO teamhub.memberships(organization_id,auth_subject,role) VALUES($1,'manager','manager'),($1,'worker','member')",[o]);
await pg.exec("INSERT INTO teamhub.member_profiles(auth_subject,display_name) VALUES('worker','João Silva')");
await pg.query("INSERT INTO teamhub.projects(id,organization_id,name,manager_subject,card_type) VALUES($1,$2,'Projeto autorizado','manager','project'),($3,$2,'Restrito outro gestor','other','project'),($4,$5,'Outro tenant','foreign','project'),($6,$2,'Produção autorizada','manager','production')",[p,o,p2,p3,o2,prod]);
await pg.query("INSERT INTO teamhub.tasks(organization_id,project_id,title,created_by_subject,created_at,assignee_subject,estimated_minutes) VALUES($1,$2,'Atividade recente','manager','2027-01-05T12:00Z','worker',90),($1,$2,'Atividade antiga','manager','2026-01-01T12:00Z','worker',120),($1,$3,'Segredo outro gestor','other','2027-01-05T12:00Z',NULL,NULL),($4,$5,'Segredo outro tenant','foreign','2027-01-05T12:00Z',NULL,NULL)",[o,p,p2,o2,p3]);
await pg.query("INSERT INTO teamhub.production_settings(organization_id,project_id,target,unit,due_date,quality_enabled) VALUES($1,$2,100,'peças','2027-02-01',true)",[o,prod]);
await pg.query("INSERT INTO teamhub.production_entries(organization_id,project_id,author_subject,quantity,operational_date,status,quality_approved,quality_rejected,quality_rework,client_request_id) VALUES($1,$2,'worker',10,'2027-01-05','approved',8,1,1,gen_random_uuid())",[o,prod]);
const sql=async(parts,...args)=>(await pg.query(parts.reduce((s,v,i)=>s+v+(i<args.length?'$'+(i+1):''),''),args)).rows;
async function call(path,role='manager'){
 let output,headers,status;const url=new URL(path,'https://nexus.test');await handleManagerReports({p:url.pathname,req:{method:'GET'},res:{writeHead:(s,h)=>{status=s;headers=h},end:b=>output=b},url,role,org:o,subject:'manager',sql,reply:(_,s,b)=>{status=s;output=b},bad:(m,s=400)=>{throw Object.assign(Error(m),{status:s})},validId:x=>typeof x==='string'&&x.length===36,todayInFortaleza:()=> '2027-01-06'});return {output,headers,status};
}
const dashboard=(await call('/api/reports')).output;assert.deepEqual(dashboard.projects.map(x=>x.project_id).sort(),[p,prod].sort());assert.deepEqual(dashboard.tasks.map(x=>x.title).sort(),['Atividade antiga','Atividade recente']);
const report=await call('/api/reports/export?format=xlsx&days=7');assert.equal(report.status,200);assert.match(report.headers['Content-Type'],/spreadsheetml/);
const xml=report.output.toString('utf8');assert.ok(xml.includes('Atividade recente'));assert.ok(xml.includes('João Silva'));assert.ok(xml.includes('Produção autorizada'));assert.ok(!xml.includes('Atividade antiga'));assert.ok(!xml.includes('Segredo'));
const pdf=await call('/api/reports/export?format=pdf&days=7&project='+p);assert.equal(pdf.status,200);const content=pdf.output.toString('latin1');assert.ok(content.includes('Atividade recente'));assert.ok(!content.includes('Produção autorizada'));assert.ok(!content.includes('Segredo'));
await assert.rejects(call('/api/reports/export?format=xlsx&project='+p2),e=>e.status===403);
await assert.rejects(call('/api/reports/export?format=xlsx&project='+p3),e=>e.status===403);
await assert.rejects(call('/api/reports/export?format=pdf','member'),e=>e.status===403);
assert.ok((await call('/api/reports/export?format=xlsx','admin')).output.toString().includes('Segredo outro gestor'));
assert.ok(!(await call('/api/reports/export?format=xlsx','admin')).output.toString().includes('Segredo outro tenant'));
if(process.env.REPORT_FIXTURE_DIR){await writeFile(process.env.REPORT_FIXTURE_DIR+'/sql-report.xlsx',report.output);await writeFile(process.env.REPORT_FIXTURE_DIR+'/sql-report.pdf',pdf.output)}
await pg.close();console.log('SQL reports: selected project, period, scoped manager, admin organization, verified native exports and no cross-tenant rows.');
