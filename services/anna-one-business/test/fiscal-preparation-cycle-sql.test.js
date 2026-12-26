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
 for(const f of ['003-company-classifications.sql','004-institution-links.sql','010-crm.sql','011-catalog.sql','012-price-lists.sql','013-proposals.sql','014-proposal-workflow.sql','015-contracts.sql','016-contract-lifecycle.sql','017-contract-amendments.sql','030-ged-foundation.sql','031-ged-versions.sql','032-fiscal-registry.sql','033-fiscal-documents.sql','034-fiscal-agenda.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(readFileSync(path('088-fiscal-command-receipts.sql'),'utf8'));
 await db.exec(readFileSync(path('050-hr-foundation.sql'),'utf8').split('CREATE TABLE business.hr_access_grants')[0].replace('BEGIN;',''));
 const critical=readFileSync(path('069-critical-concurrency.sql'),'utf8').split('CREATE FUNCTION business.require_critical_serializable()')[1].split('CREATE TRIGGER financial_installment_serial')[0];
 await db.exec('CREATE FUNCTION business.require_critical_serializable()'+critical);
 for(const f of ['066-tax-rule-foundation.sql','067-tax-simulations.sql','084-commercial-command-receipts.sql','097-fiscal-preparation.sql'])await db.exec(readFileSync(path(f),'utf8'));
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


 const fiscal=async(k,p,id=randomUUID())=>(await q('SELECT * FROM business.run_fiscal_command($1,$2::uuid,$3::jsonb)',[k,id,JSON.stringify(p)])).rows[0].item;
 const run=async(k,p,id=randomUUID())=>(await q('SELECT * FROM business.run_tax_preparation_command($1,$2::uuid,$3::jsonb)',[k,id,JSON.stringify(p)])).rows[0];
 const twice=async(k,p)=>{const id=randomUUID(),first=await run(k,p,id);equal(first.reused,false,k);equal(await run(k,p,id),{item:first.item,reused:true});return first.item;};
 await as(ids.owner);await db.exec("SET default_transaction_isolation TO 'serializable'");
 const day=(await q("SELECT (now() AT TIME ZONE 'America/Fortaleza')::date::text d,((now() AT TIME ZONE 'America/Fortaleza')::date-10)::text old,((now() AT TIME ZONE 'America/Fortaleza')::date+10)::text future,((now() AT TIME ZONE 'America/Fortaleza')::date-1)::text prior")).rows[0];
 const rule={rule_code:'FICTICIO',effective_on:day.old,valid_until:day.future,tax_name:'Tributo de demonstração',jurisdiction:'municipal',locality:'Fictícia',applicability:'Exemplo, não norma',source_reference:'Documento fictício',notes:'Sem efeito fiscal'};
 const req=randomUUID(),rr=await run('rule_create',rule,req),ruleId=rr.item.id;
 equal((await run('rule_create',rule,req)).item,rr.item);await reject(run('rule_create',{...rule,notes:'Outra'},req),'P0971');
 const sim={rule_id:ruleId,reference_on:day.d,base_amount:'100.01',rate_percent:'3.000000',assumptions:'Hipotético'};
 await reject(run('tax_simulate',sim),'P0972');
 await twice('rule_review',{id:ruleId,decision:'reviewed',evidence:'Revisão fictícia'});
 const result=await twice('tax_simulate',sim);equal(result.result_amount,'3.00');equal(result.formula_version,'percentage-v1');
 await reject(run('tax_simulate',{...sim,base_amount:'100.001'}),'22023');await reject(run('tax_simulate',{...sim,rate_percent:'101'}),'23514');
 await twice('rule_create',{...rule,effective_on:day.prior});
 await reject(run('tax_simulate',sim),'P0972');
 equal(await count('business.tax_simulations'),1);
 const profile={company_id:ids.seller,establishment_id:ids.est,effective_on:day.old,regime:'Regime fictício, não validado',nature_code:null,cnae:null,uf:'PI',municipality_code:'0000000',state_registration:null,municipal_registration:null,address:null,source_reference:'Cadastro fictício'};
 const fp=(await fiscal('profile_create',profile)).profile_id,branch=(await fiscal('profile_create',{...profile,establishment_id:ids.branch})).profile_id;
 const doc={company_id:ids.seller,party_id:ids.customer,category:'fiscal',title:'Parecer documental fictício',reference:'DOC-FICTICIO',issued_on:day.d,expires_on:day.future,notes:'Dados sintéticos, sem valor legal'};
 const gd=(await fiscal('ged_create',doc)).document_id;
 const otherDoc=(await fiscal('ged_create',{...doc,company_id:ids.otherCompany,reference:'OUTRO'})).document_id;
 const wrongDoc=(await fiscal('ged_create',{...doc,party_id:ids.wrongCustomer,reference:'OUTRA-PARTE'})).document_id;
 const bytes=Buffer.from('%PDF-1.4\n% Documento sintético\n%%EOF\n').toString('base64');
 const upload=async id=>(await fiscal('ged_upload',{id,filename:'parecer.pdf',content:bytes,note:'Teste'})).version_id;
 const evidence=await upload(gd),otherEvidence=await upload(otherDoc),wrongEvidence=await upload(wrongDoc);
 const base={profile_id:fp,counterparty_id:ids.customer,contract_id:null,internal_reference:'PREP-1',service_on:day.d,service_code:'FICTICIO',description:'Serviço fictício sem emissão',gross_amount:'100.01',provider_route:'national',layout_reference:'1.02',source_reference:'Referência fictícia'};
 const draft=(await twice('preparation_create',base)).id;
 await reject(run('preparation_create',base),'23505');
 await reject(run('preparation_create',{...base,internal_reference:'BAD',counterparty_id:ids.seller}),'P0972');
 await reject(run('preparation_create',{...base,internal_reference:'BAD',counterparty_id:ids.wrongCustomer}),'P0972');
 await reject(run('preparation_create',{...base,internal_reference:'BAD',service_on:day.future}),'P0972');
 await reject(run('preparation_create',{...base,internal_reference:'BAD',provider_route:'municipal'}),'23514');
 await reject(run('preparation_create',{...base,internal_reference:'BAD',contract_id:randomUUID()}),'P0972');
 const unconfirmed=(await twice('preparation_create',{...base,internal_reference:'PREP-2',provider_route:'unconfirmed',layout_reference:'unconfirmed'})).id;
 const rev={id:draft,revision:1,status:'reviewed',reason:'Revisão documental fictícia',professional_reference:'Parecer fictício',evidence_version_id:evidence};
 await reject(run('preparation_review',{...rev,id:unconfirmed}),'P0972');
 await reject(run('preparation_review',{...rev,evidence_version_id:otherEvidence}),'P0972');
 await reject(run('preparation_review',{...rev,evidence_version_id:wrongEvidence}),'P0972');
 await reject(run('preparation_review',{...rev,professional_reference:null}),'23514');
 await reject(run('preparation_review',{...rev,revision:2}),'P0972');
 await twice('preparation_review',rev);
 await reject(run('preparation_review',rev),'P0972');
 await twice('preparation_withdraw',{id:draft,revision:2,status:'withdrawn',reason:'Retirada fictícia',evidence_version_id:null,professional_reference:null});
 await reject(run('preparation_review',{...rev,revision:3}),'P0972');
 await twice('preparation_review',{id:unconfirmed,revision:1,status:'rejected',reason:'Rota não confirmada',professional_reference:null,evidence_version_id:null});
 // Real production SQL for the contractual origin; no external calls or tax documents.
 const cat=(await cmd('category_create',{name:'Fictício'})).item.category_id;
 const item=(await cmd('item_create',{category_id:cat,kind:'service',name:'Serviço fictício',description:'Teste',unit:'unit'})).item.item_id;
 const list=(await cmd('list_create',{seller_id:ids.seller,name:'Tabela fictícia',segment:null,payment_terms:null})).item.list_id;
 const price=(await cmd('price_create',{list_id:list,item_id:item,unit_price:'100.01',valid_from:day.old,valid_until:null})).item.entry_id;
 const prop=(await cmd('proposal_create',{customer_id:ids.customer,list_id:list,opportunity_id:null,title:'Proposta fictícia',valid_until:day.future,payment_terms:'Teste',notes:'Teste',lines:[{price_entry_id:price,quantity:'1.000',discount_pct:'0.00'}]})).item.proposal_id;
 let order;for(const [revision,status,reference] of [[1,'submitted',null],[2,'approved',null],[3,'issued',null],[4,'accepted','Aceite fictício'],[5,'converted',null]]){const r=await cmd('proposal_advance',{id:prop,revision,status,reference});if(status==='converted')order=r.item.order_id;}
 const contract=(await q('SELECT * FROM business.create_contract($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[order,null,'Serviço fictício','service',day.d,day.future,'Teste','Minuta',null,randomUUID()])).rows[0].contract_id;
 await reject(run('preparation_create',{...base,internal_reference:'UNSIGNED',contract_id:contract}),'P0972');
 for(const [revision,status,reference,signed_on] of [[1,'submitted',null,null],[2,'approved',null,null],[3,'signed','Assinatura fictícia',day.d],[4,'active',null,null]])await q('SELECT * FROM business.advance_contract($1,$2,$3,$4,$5,$6)',[contract,revision,status,reference,signed_on,randomUUID()]);
 const withContract=(await twice('preparation_create',{...base,internal_reference:'PREP-3',contract_id:contract})).id;
 equal((await q('SELECT contract_id FROM business.nfse_preparations WHERE id=$1',[withContract])).rows[0].contract_id,contract);
 await fiscal('profile_create',{...profile,effective_on:day.d,regime:'Novo perfil fictício'});
 await reject(run('preparation_review',{...rev,id:withContract}),'P0972');
 await reject(run('preparation_create',{...base,internal_reference:'SUPERSEDED'}),'P0972');
 const latest=(await q('SELECT id FROM business.fiscal_profiles WHERE establishment_id=$1 ORDER BY effective_on DESC LIMIT 1',[ids.est])).rows[0].id;
 const latestDraft=(await twice('preparation_create',{...base,profile_id:latest,internal_reference:'PREP-4',contract_id:contract})).id;
 await twice('preparation_review',{...rev,id:latestDraft});equal(await count('business.nfse_preparations'),4);equal(await count('business.nfse_preparation_events'),4);
 const api=readFileSync(new URL('../src/index.js',import.meta.url),'utf8'),route=api.slice(api.indexOf("if(path==='/v1/fiscal-preparations'&&request.method==='GET')")),sql=route.split('`')[1];
 const projected=(await q(sql,[ids.tenant])).rows[0].data;
 equal(projected.items.length,4);equal(projected.items.find(x=>x.id===draft).history.map(x=>x.status),['reviewed','withdrawn']);equal(projected.items.find(x=>x.id===withContract).context_valid,false);equal(projected.items.find(x=>x.id===latestDraft).status,'reviewed');check(projected.evidence.every(x=>!('content' in x)),'GED content not returned');
 equal(await count('business.fiscal_documents'),0);equal(await count('business.fiscal_obligations'),0);
 await as(ids.editor);equal(await count('business.nfse_preparations'),0);await reject(run('preparation_create',base),'42501');
 await as(ids.other,ids.otherTenant);equal(await count('business.tax_preparation_receipts'),0);await reject(run('tax_simulate',sim),'42501');
 console.log('Fiscal preparation:',checks,'SQL checks; no official document, calculation, transmission or payment.');
}finally{await db.close();}
