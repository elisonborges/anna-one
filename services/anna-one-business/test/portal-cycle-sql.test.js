// GED and fiscal declaration simulation on disposable PGlite; never issues or cancels official tax documents.
// No production connection, customer data, external calls, provider checkout or fiscal operation.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
const db=new PGlite();await db.waitReady;
const ids=Object.fromEntries(['owner','editor','viewer','other','tenant','otherTenant','seller','customer','wrongCustomer','otherCompany','est','branch','customerUser','accountantUser','ungrantedUser'].map((k,i)=>[k,'10000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]));
const path=f=>new URL('../../../app/business/db/'+f,import.meta.url);
const q=(s,p=[])=>db.query(s,p);
let checks=0;
const check=(v,msg)=>{assert.ok(v,msg);checks++};
const equal=(a,b,msg)=>{assert.deepEqual(a,b,msg);checks++};
const reject=async(p,code)=>{await assert.rejects(p,e=>e.code===code);checks++};
const as=async(actor,tenant=ids.tenant)=>db.exec(`SET SESSION AUTHORIZATION anna_business_runtime; SELECT set_config('anna.actor_id','${actor}',false),set_config('anna.tenant_id','${tenant}',false)`);
const cmd=async(k,p,id=randomUUID())=>(await q('SELECT * FROM business.run_commercial_command($1,$2::uuid,$3::jsonb)',[k,id,JSON.stringify(p)])).rows[0];
const count=async(t)=>Number((await q('SELECT count(*) n FROM '+t)).rows[0].n);
try{
 await db.exec(`CREATE ROLE anna_business_runtime LOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER;
 CREATE TABLE public.app_users(id uuid PRIMARY KEY);
 CREATE TABLE public.institutions(id uuid PRIMARY KEY,name text,status text);
 CREATE TABLE public.platform_admins(user_id uuid PRIMARY KEY REFERENCES public.app_users);
 INSERT INTO public.app_users VALUES ('${ids.owner}'),('${ids.editor}'),('${ids.viewer}'),('${ids.other}'),('${ids.customerUser}'),('${ids.accountantUser}'),('${ids.ungrantedUser}');`);
 for(const f of ['001-foundation.sql','002-registry-write.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(readFileSync(new URL('../provisioning.example.sql',import.meta.url),'utf8'));
 for(const f of ['003-company-classifications.sql','004-institution-links.sql','010-crm.sql','011-catalog.sql','012-price-lists.sql','013-proposals.sql','014-proposal-workflow.sql','015-contracts.sql','030-ged-foundation.sql','031-ged-versions.sql','032-fiscal-registry.sql','033-fiscal-documents.sql','034-fiscal-agenda.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(readFileSync(path('088-fiscal-command-receipts.sql'),'utf8'));
 const critical=readFileSync(path('069-critical-concurrency.sql'),'utf8').split('CREATE FUNCTION business.require_critical_serializable()')[1].split('CREATE TRIGGER stock_movement_serial')[0].split('CREATE TRIGGER financial_installment_serial')[0];
 await db.exec('CREATE FUNCTION business.require_critical_serializable()'+critical);
 for(const f of ['044-portal-grants.sql','045-portal-publications.sql','046-accounting-center.sql','048-portal-services.sql','093-portal-command-receipts.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(`INSERT INTO business.tenants(id,code,name,kind) VALUES ('${ids.tenant}','TST_COM','Ambiente Comercial Fictício','internal'),('${ids.otherTenant}','TST_EXT','Outro contexto','customer');
 INSERT INTO business.tenant_memberships(tenant_id,user_id,role) VALUES ('${ids.tenant}','${ids.owner}','owner'),('${ids.tenant}','${ids.editor}','registry_editor'),('${ids.tenant}','${ids.viewer}','registry_viewer'),('${ids.otherTenant}','${ids.other}','owner');
 INSERT INTO core.parties(id,tenant_id,kind,legal_name,cnpj_root,created_by) VALUES
 ('${ids.seller}','${ids.tenant}','PJ','Empresa Emissora Fictícia','12ABC345','${ids.owner}'),
 ('${ids.customer}','${ids.tenant}','PJ','Cliente Fictício','22ABC345','${ids.owner}'),
 ('${ids.wrongCustomer}','${ids.tenant}','PJ','Outro Cliente Fictício','32ABC345','${ids.owner}'),('${ids.otherCompany}','${ids.tenant}','PJ','Outra empresa fictícia','42ABC345','${ids.owner}');
 INSERT INTO business.companies(tenant_id,party_id) VALUES ('${ids.tenant}','${ids.seller}'),('${ids.tenant}','${ids.otherCompany}');
 INSERT INTO business.party_roles(tenant_id,party_id,role) VALUES ('${ids.tenant}','${ids.customer}','customer'),('${ids.tenant}','${ids.wrongCustomer}','service_provider');
 INSERT INTO core.establishments(id,tenant_id,party_id,cnpj_root,cnpj,name,kind,created_by) SELECT '${ids.est}','${ids.tenant}','${ids.seller}','12ABC345',x,'Matriz fictícia','matrix','${ids.owner}' FROM (SELECT '12ABC3450001'||lpad(n::text,2,'0') x FROM generate_series(0,99) n) t WHERE core.valid_cnpj(x);
 INSERT INTO core.establishments(id,tenant_id,party_id,cnpj_root,cnpj,name,kind,created_by) SELECT '${ids.branch}','${ids.tenant}','${ids.seller}','12ABC345',x,'Filial fictícia','branch','${ids.owner}' FROM (SELECT '12ABC3450002'||lpad(n::text,2,'0') x FROM generate_series(0,99) n) t WHERE core.valid_cnpj(x);`);

 await db.exec("SET default_transaction_isolation TO 'serializable'");
 const expired=randomUUID();
 await q("INSERT INTO business.portal_grants(id,tenant_id,company_id,party_id,user_id,portal_role,valid_from,valid_until,reason,operation_id,created_by) VALUES($1,$2,$3,$4,$5,'accountant',(now() AT TIME ZONE 'America/Fortaleza')::date-3,(now() AT TIME ZONE 'America/Fortaleza')::date-1,'Concessão expirada fictícia',$6,$7)",[expired,ids.tenant,ids.otherCompany,ids.wrongCustomer,ids.ungrantedUser,randomUUID(),ids.owner]);
 const run=async(k,p,id=randomUUID())=>(await q('SELECT * FROM business.run_portal_command($1,$2::uuid,$3::jsonb)',[k,id,JSON.stringify(p)])).rows[0];
 const fiscal=async(k,p)=>(await q('SELECT * FROM business.run_fiscal_command($1,$2::uuid,$3::jsonb)',[k,randomUUID(),JSON.stringify(p)])).rows[0].item;
 const twice=async(k,p)=>{const id=randomUUID(),first=await run(k,p,id);equal(first.reused,false,k+' first');equal(await run(k,p,id),{item:first.item,reused:true},k+' replay');return first.item;};
 const portal=async user=>{await as(user);await db.exec("SELECT set_config('anna.portal_read','yes',false)");};
 await as(ids.owner);await db.exec("SET default_transaction_isolation TO 'serializable'");
 const d=(await q("SELECT (now() AT TIME ZONE 'America/Fortaleza')::date::text today,((now() AT TIME ZONE 'America/Fortaleza')::date+15)::text future,((now() AT TIME ZONE 'America/Fortaleza')::date-3)::text past,date_trunc('month',now())::date::text AS month")).rows[0];
 const base={company_id:ids.seller,party_id:ids.customer,user_id:ids.customerUser,portal_role:'customer',valid_from:d.today,valid_until:d.future,reason:'Concessão fictícia'};
 const cg=(await twice('grant_create',base)).grant_id;
 const ag=(await twice('grant_create',{...base,party_id:ids.wrongCustomer,user_id:ids.accountantUser,portal_role:'accountant'})).grant_id;
 const ag2=(await twice('grant_create',{...base,company_id:ids.otherCompany,party_id:ids.wrongCustomer,user_id:ids.accountantUser,portal_role:'accountant'})).grant_id;
 await reject(run('grant_create',{...base,user_id:ids.owner}),'P0932');
 await reject(run('grant_create',{...base,party_id:ids.wrongCustomer}),'P0932');
 function fixturePdf(){let s='%PDF-1.4\n';let offsets=[0];for(const [i,value] of ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>','<< /Length 0 >>\nstream\n\nendstream'].entries()){offsets.push(Buffer.byteLength(s));s+=(i+1)+' 0 obj\n'+value+'\nendobj\n';}const at=Buffer.byteLength(s);s+='xref\n0 5\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+at+'\n%%EOF\n';return Buffer.from(s);}
 const pdf=fixturePdf(),hash=createHash('sha256').update(pdf).digest('hex');
 async function document(company_id,party_id,reference){const x=await fiscal('ged_create',{company_id,party_id,category:'fiscal',title:'PDF fictício '+reference,reference,issued_on:d.today,expires_on:d.future,notes:'Sem efeito fiscal'});return (await fiscal('ged_upload',{id:x.document_id,filename:'ficticio.pdf',content:pdf.toString('base64'),note:'Teste'})).version_id;}
 const v=await document(ids.seller,ids.customer,'DOC-1'),v2=await document(ids.otherCompany,ids.customer,'DOC-2');
 const pub={grant_id:cg,version_id:v,reason:'Cópia fictícia',competence:null,accounting_kind:null};
 const customerPub=(await twice('publish',pub)).publication_id;
 const accountantPub=(await twice('publish',{...pub,grant_id:ag,competence:d.month,accounting_kind:'document'})).publication_id;
 const accountantPub2=(await twice('publish',{...pub,grant_id:ag2,version_id:v2,competence:d.month,accounting_kind:'statement'})).publication_id;
 await reject(run('publish',{...pub,version_id:v2}),'P0932');
 await reject(run('publish',{...pub,grant_id:ag2}),'P0932');
 await reject(run('publish',{...pub,competence:d.month,accounting_kind:'statement'}),'P0932');
 const pend=(await twice('pendency_create',{grant_id:ag,competence:d.month,title:'Pendência fictícia',description:'Sem obrigação real',due_on:d.future})).pendency_id;
 await reject(run('pendency_create',{grant_id:cg,competence:d.month,title:'incompatível',description:'teste',due_on:null}),'P0932');
 await twice('case_owner',{grant_id:cg,contract_id:null,title:'Solicitação interna',description:'Teste'});
 await portal(ids.customerUser);
 equal((await q("SELECT * FROM business.portal_grant_labels()")).rows,[{grant_id:cg,company_name:'Empresa Emissora Fictícia',party_name:'Cliente Fictício'}]);
 equal(await count('core.parties'),0);equal(await count('business.document_versions'),0);
 equal((await q('SELECT id,sha256_hex,size_bytes FROM business.portal_publications')).rows,[{id:customerPub,sha256_hex:hash,size_bytes:pdf.length}]);
 equal(await count('business.accounting_pendencies'),0);
 const c={grant_id:cg,title:'Solicitação fictícia',description:'Documento de teste'},req=randomUUID(),first=await run('case_customer',c,req);
 equal(await run('case_customer',c,req),{item:first.item,reused:true});await reject(run('case_customer',{...c,title:'diferente'},req),'P0931');
 await reject(run('case_customer',{...c,grant_id:ag}),'42501');await reject(run('grant_revoke',{id:cg,reason:'Teste'}),'42501');
 await portal(ids.accountantUser);
 equal((await q('SELECT grant_id FROM business.portal_grant_labels() ORDER BY grant_id')).rows.map(x=>x.grant_id).sort(),[ag,ag2].sort());
 equal((await q('SELECT id FROM business.portal_publications ORDER BY id')).rows.map(x=>x.id).sort(),[accountantPub,accountantPub2].sort());
 equal(await count('business.portal_service_cases'),0);equal(await count('business.accounting_pendencies'),1);await reject(run('case_customer',{...c,grant_id:ag}),'42501');
 await portal(ids.ungrantedUser);equal(await count('business.portal_publications'),0);equal(await count('business.portal_grants'),0);equal(await count('business.accounting_pendencies'),0);equal((await q('SELECT * FROM business.portal_grant_labels()')).rows,[]);
 await as(ids.owner);
 for(const status of ['accepted','in_progress','waiting_customer','in_progress','completed'])await twice('case_update',{id:first.item.case_id,status,message:'Atualização fictícia'});
 await reject(run('case_update',{id:first.item.case_id,status:'accepted',message:'Inválida'}),'P0932');
 await twice('pendency_close',{id:pend,reason:'Conferência fictícia'});await twice('publication_revoke',{id:accountantPub,reason:'Retirada fictícia'});
 await portal(ids.accountantUser);equal((await q('SELECT id FROM business.portal_publications')).rows,[{id:accountantPub2}]);equal(await count('business.accounting_pendencies'),1);
 await as(ids.owner);await twice('grant_revoke',{id:cg,reason:'Revogação fictícia'});
 await portal(ids.customerUser);equal(await count('business.portal_publications'),0);equal(await count('business.portal_service_cases'),0);await reject(run('case_customer',c,req),'42501');
 await as(ids.owner);await twice('grant_revoke',{id:ag2,reason:'Revogação fictícia'});
 await portal(ids.accountantUser);equal(await count('business.portal_publications'),0);equal((await q('SELECT * FROM business.portal_grant_labels()')).rows.map(x=>x.grant_id),[ag]);
 await as(ids.owner);equal(await count('business.portal_publications'),3);equal(await count('business.portal_service_cases'),2);equal(await count('business.document_versions'),2);
 console.log('Portal externo e Central Contábil: '+checks+' verificações SQL isoladas aprovadas.');
}finally{await db.close();}
