// GED and fiscal declaration simulation on disposable PGlite; never issues or cancels official tax documents.
// No production connection, customer data, external calls, provider checkout or fiscal operation.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
const db=new PGlite();await db.waitReady;
const ids=Object.fromEntries(['owner','editor','viewer','other','tenant','otherTenant','seller','customer','wrongCustomer','otherCompany','est','branch'].map((k,i)=>[k,'10000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]));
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
 INSERT INTO public.app_users VALUES ('${ids.owner}'),('${ids.editor}'),('${ids.viewer}'),('${ids.other}');`);
 for(const f of ['001-foundation.sql','002-registry-write.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(readFileSync(new URL('../provisioning.example.sql',import.meta.url),'utf8'));
 for(const f of ['003-company-classifications.sql','004-institution-links.sql','010-crm.sql','011-catalog.sql','012-price-lists.sql','013-proposals.sql','014-proposal-workflow.sql','030-ged-foundation.sql','031-ged-versions.sql','032-fiscal-registry.sql','033-fiscal-documents.sql','034-fiscal-agenda.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(readFileSync(path('088-fiscal-command-receipts.sql'),'utf8'));
 await db.exec(`INSERT INTO business.tenants(id,code,name,kind) VALUES ('${ids.tenant}','TST_COM','Ambiente Comercial Fictício','internal'),('${ids.otherTenant}','TST_EXT','Outro contexto','customer');
 INSERT INTO business.tenant_memberships(tenant_id,user_id,role) VALUES ('${ids.tenant}','${ids.owner}','owner'),('${ids.tenant}','${ids.editor}','registry_editor'),('${ids.tenant}','${ids.viewer}','registry_viewer'),('${ids.otherTenant}','${ids.other}','owner');
 INSERT INTO core.parties(id,tenant_id,kind,legal_name,cnpj_root,created_by) VALUES
 ('${ids.seller}','${ids.tenant}','PJ','Empresa Emissora Fictícia','12ABC345','${ids.owner}'),
 ('${ids.customer}','${ids.tenant}','PJ','Cliente Fictício','22ABC345','${ids.owner}'),
 ('${ids.wrongCustomer}','${ids.tenant}','PJ','Outro Cliente Fictício','32ABC345','${ids.owner}'),('${ids.otherCompany}','${ids.tenant}','PJ','Outra empresa fictícia','42ABC345','${ids.owner}');
 INSERT INTO business.companies(tenant_id,party_id) VALUES ('${ids.tenant}','${ids.seller}'),('${ids.tenant}','${ids.otherCompany}');
 INSERT INTO business.party_roles(tenant_id,party_id,role) VALUES ('${ids.tenant}','${ids.customer}','customer');
 INSERT INTO core.establishments(id,tenant_id,party_id,cnpj_root,cnpj,name,kind,created_by) SELECT '${ids.est}','${ids.tenant}','${ids.seller}','12ABC345',x,'Matriz fictícia','matrix','${ids.owner}' FROM (SELECT '12ABC3450001'||lpad(n::text,2,'0') x FROM generate_series(0,99) n) t WHERE core.valid_cnpj(x);
 INSERT INTO core.establishments(id,tenant_id,party_id,cnpj_root,cnpj,name,kind,created_by) SELECT '${ids.branch}','${ids.tenant}','${ids.seller}','12ABC345',x,'Filial fictícia','branch','${ids.owner}' FROM (SELECT '12ABC3450002'||lpad(n::text,2,'0') x FROM generate_series(0,99) n) t WHERE core.valid_cnpj(x);`);

 const run=async(k,p,id=randomUUID())=>(await q('SELECT * FROM business.run_fiscal_command($1,$2::uuid,$3::jsonb)',[k,id,JSON.stringify(p)])).rows[0];
 const twice=async(k,p)=>{const id=randomUUID(),first=await run(k,p,id);equal(first.reused,false,k+' first');equal(await run(k,p,id),{item:first.item,reused:true},k+' replay');return first.item;};
 await as(ids.owner);
 const day=(await q("SELECT (now() AT TIME ZONE 'America/Fortaleza')::date::text d,((now() AT TIME ZONE 'America/Fortaleza')::date-10)::text old,((now() AT TIME ZONE 'America/Fortaleza')::date+15)::text future,((now() AT TIME ZONE 'America/Fortaleza')::date+1)::text next")).rows[0];
 const doc={company_id:ids.seller,party_id:ids.customer,category:'fiscal',title:'Documento fiscal fictício',reference:'DOC-FICTICIO',issued_on:day.d,expires_on:day.future,notes:'Dados sintéticos, sem valor legal'};
 await reject(run('ged_create',doc),'40001');await db.exec("SET default_transaction_isolation TO 'serializable'");
 await as(ids.editor);await reject(run('ged_create',doc),'42501');await as(ids.owner);
 const document=await twice('ged_create',doc);
 const id=document.document_id;
 await reject(run('ged_create',{...doc,expires_on:day.old}),'P0882');
 const pdf=Buffer.from('%PDF-1.4\n% Fixture synthetic bytes; no official document\n%%EOF\n');
 const pdf2=Buffer.from('%PDF-1.4\n% Second synthetic version\n%%EOF\n');
 const upload={id,filename:'documento-ficticio.pdf',content:pdf.toString('base64'),note:'Primeira versão fictícia'};
 const bad=Buffer.from('not a pdf');await reject(run('ged_upload',{...upload,content:bad.toString('base64')}),'P0882');
 const v1=await twice('ged_upload',upload);
 equal(v1.version_no,1);equal(v1.sha256_hex,createHash('sha256').update(pdf).digest('hex'));
 await reject(run('ged_upload',upload),'P0882');
 const v2=await twice('ged_upload',{...upload,content:pdf2.toString('base64'),note:'Segunda versão fictícia'});
 equal(v2.version_no,2);
 const found=(await q("SELECT encode(content,'base64') bytes,size_bytes,sha256_hex FROM business.document_versions WHERE id=$1",[v1.version_id])).rows[0];
 equal(Buffer.from(found.bytes,'base64').toString(),pdf.toString());equal(found.size_bytes,pdf.length);equal(found.sha256_hex,v1.sha256_hex);
 // A file close to the configured 1 MiB limit may be retried without storing base64 in the receipt.
 const near=Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(1048576-15,65),Buffer.from('%%EOF\n')]);
 equal(near.length,1048576);
 const large=await twice('ged_upload',{...upload,filename:'limite-ficticio.pdf',content:near.toString('base64'),note:'Limite de tamanho fictício'});equal(large.version_no,3);
 const profile={company_id:ids.seller,establishment_id:ids.est,effective_on:day.old,regime:'Regime fictício, não validado',nature_code:null,cnae:null,uf:'PI',municipality_code:'0000000',state_registration:null,municipal_registration:null,address:null,source_reference:'Cadastro fictício'};
 const fdoc={establishment_id:ids.est,document_id:id,counterparty_id:ids.customer,direction:'incoming',kind:'other',number:'FICTICIO-1',series:'TESTE',external_key:null,issued_on:day.d,total:'125.50',declared_status:'issued',source_reference:'Origem fictícia, sem validade oficial'};
 await reject(run('fiscal_create',fdoc),'P0882');
 const fp=await twice('profile_create',profile);
 await twice('profile_create',{...profile,effective_on:day.next,regime:'Vigência futura fictícia'});
 const fd=await twice('fiscal_create',fdoc);
 equal((await q('SELECT fiscal_profile_id,declared_status,total::text FROM business.fiscal_documents WHERE id=$1',[fd.fiscal_document_id])).rows[0],{fiscal_profile_id:fp.profile_id,declared_status:'issued',total:'125.50'});
 await reject(run('fiscal_create',fdoc),'P0882');
 const proof=await twice('ged_create',{...doc,title:'Comprovante fictício',reference:'PROVA-FICTICIA',expires_on:null});
 const foreign=await twice('ged_create',{...doc,company_id:ids.otherCompany,title:'Prova de outra empresa',reference:'FORA-FICTICIA'});
 const obligation={establishment_id:ids.est,title:'Obrigação fiscal fictícia',kind:'declaration',period:'Competência fictícia',due_on:day.future,source_reference:'Fonte hipotética',document_id:id};
 const o=await twice('obligation_create',obligation);
 const close={id:o.obligation_id,status:'fulfilled',closed_on:day.d,note:'Cumprimento declarado fictício',evidence_id:proof.document_id};
 await reject(run('obligation_close',{...close,evidence_id:null}),'P0882');
 await reject(run('obligation_close',{...close,evidence_id:foreign.document_id}),'P0882');
 await reject(run('obligation_close',{...close,closed_on:day.next}),'P0882');
 await twice('obligation_close',close);
 equal((await q('SELECT status,evidence_id FROM business.fiscal_obligations WHERE id=$1',[o.obligation_id])).rows[0],{status:'fulfilled',evidence_id:proof.document_id});
 const o2=await twice('obligation_create',{...obligation,title:'Obrigação de teste cancelada'});
 await twice('obligation_close',{id:o2.obligation_id,status:'cancelled',closed_on:day.d,note:'Cancelamento interno fictício',evidence_id:null});
 const cancel={id:fd.fiscal_document_id,cancelled_on:day.d,evidence_id:proof.document_id,reason:'Cancelamento externo meramente fictício',source_reference:'PROTOCOLO-TESTE'};
 await reject(run('fiscal_cancel',{...cancel,evidence_id:id}),'P0882');
 await reject(run('fiscal_cancel',{...cancel,evidence_id:foreign.document_id}),'P0882');
 await reject(run('fiscal_cancel',{...cancel,cancelled_on:day.old}),'P0882');
 const event=await twice('fiscal_cancel',cancel);
 await reject(run('fiscal_cancel',cancel),'P0882');
 equal((await q('SELECT declared_status,total::text FROM business.fiscal_documents WHERE id=$1',[fd.fiscal_document_id])).rows[0],{declared_status:'issued',total:'125.50'},'original declaration unchanged');
 // Actual dashboard and list projection now report recorded cancellation while excluding issued value.
 const api=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');
 const projection=async(route,alias)=>{const query=api.split("if(path==='/v1/"+route+"'&&request.method==='GET')")[1].split('execute(sql,tenant,user,`')[1].split('`,[tenant])')[0];return (await q(query,[ids.tenant])).rows[0][alias];};
 const dashboard=(await projection('fiscal-dashboard','dashboard')).companies.find(c=>c.id===ids.seller);
 equal(dashboard.incoming,1);equal(dashboard.cancelled_docs,1);equal(Number(dashboard.incoming_value),0);equal(dashboard.fulfilled,1);equal(dashboard.fulfilled_without_evidence,0);equal(dashboard.cancelled_obligations,1);
 const detail=(await projection('fiscal-documents','data')).items.find(x=>x.id===fd.fiscal_document_id);
 equal(detail.declared_status,'cancelled');equal(detail.original_status,'issued');equal(detail.cancellation_source,cancel.source_reference);
 await as(ids.viewer);await reject(run('ged_upload',upload),'42501');equal(await count('business.document_versions'),0);
 await as(ids.other,ids.otherTenant);await reject(run('ged_create',doc),'42501');equal(await count('business.fiscal_documents'),0);
 await db.exec('SET SESSION AUTHORIZATION postgres');
 const receipt=(await q("SELECT result::text,fingerprint FROM business.fiscal_command_receipts WHERE operation=$1 AND result->>'version_id'=$2",['ged_upload',large.version_id])).rows[0];
 equal(receipt.fingerprint.length,64);check(receipt.result.length<250&&!receipt.result.includes('JVBER'),'receipt contains hash only, no PDF bytes or file name');
 equal(await count('business.document_versions'),3);equal(await count('business.fiscal_document_cancellations'),1);
 console.log('GED e fiscal SQL 088: '+checks+' verificações fictícias aprovadas.');
}finally{await db.close();}
