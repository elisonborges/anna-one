// Controladoria e diário gerencial on disposable PGlite; no banking or actual payments.
// No production connection, customer data, external calls, provider checkout or fiscal operation.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const db=new PGlite();await db.waitReady;
const ids=Object.fromEntries(['owner','editor','viewer','other','tenant','otherTenant','seller','customer','wrongCustomer','otherCompany'].map((k,i)=>[k,'10000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]));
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
 for(const f of ['003-company-classifications.sql','004-institution-links.sql','010-crm.sql','011-catalog.sql','012-price-lists.sql','013-proposals.sql','014-proposal-workflow.sql','015-contracts.sql','016-contract-lifecycle.sql','017-contract-amendments.sql','020-finance-foundation.sql','021-financial-settlements.sql','022-treasury.sql','023-finance-recurring.sql','024-cashflow-reconciliation.sql'])await db.exec(readFileSync(path(f),'utf8'));
 for(const f of ['035-management-dimensions.sql','036-management-allocations.sql','037-management-budgets.sql','038-management-periods.sql'])await db.exec(readFileSync(path(f),'utf8'));
 const hr=readFileSync(path('050-hr-foundation.sql'),'utf8').split('CREATE TABLE business.hr_access_grants')[0].replace('BEGIN;','');await db.exec(hr);
 await db.exec(readFileSync(path('068-double-entry-ledger.sql'),'utf8'));
 const critical=readFileSync(path('069-critical-concurrency.sql'),'utf8');
 await db.exec(critical.split('CREATE TRIGGER financial_installment_serial')[0].replace('BEGIN;',''));
 await db.exec('CREATE FUNCTION business.guard_ledger_period_write()'+critical.split('CREATE FUNCTION business.guard_ledger_period_write()')[1].split('CREATE OR REPLACE FUNCTION business.guard_resource_write()')[0]);
 
 await db.exec(readFileSync(path('089-management-command-receipts.sql'),'utf8'));
 await db.exec(`INSERT INTO business.tenants(id,code,name,kind) VALUES ('${ids.tenant}','TST_COM','Ambiente Comercial Fictício','internal'),('${ids.otherTenant}','TST_EXT','Outro contexto','customer');
 INSERT INTO business.tenant_memberships(tenant_id,user_id,role) VALUES ('${ids.tenant}','${ids.owner}','owner'),('${ids.tenant}','${ids.editor}','registry_editor'),('${ids.tenant}','${ids.viewer}','registry_viewer'),('${ids.otherTenant}','${ids.other}','owner');
 INSERT INTO core.parties(id,tenant_id,kind,legal_name,cnpj_root,created_by) VALUES
 ('${ids.seller}','${ids.tenant}','PJ','Empresa Emissora Fictícia','12ABC345','${ids.owner}'),
 ('${ids.customer}','${ids.tenant}','PJ','Cliente Fictício','22ABC345','${ids.owner}'),
 ('${ids.wrongCustomer}','${ids.tenant}','PJ','Outro Cliente Fictício','32ABC345','${ids.owner}'),('${ids.otherCompany}','${ids.tenant}','PJ','Outra empresa fictícia','42ABC345','${ids.owner}');
 INSERT INTO business.companies(tenant_id,party_id) VALUES ('${ids.tenant}','${ids.seller}'),('${ids.tenant}','${ids.otherCompany}');
 INSERT INTO business.party_roles(tenant_id,party_id,role) VALUES ('${ids.tenant}','${ids.customer}','customer');`);


 const run=async(k,p,id=randomUUID())=>(await q('SELECT * FROM business.run_management_command($1,$2::uuid,$3::jsonb)',[k,id,JSON.stringify(p)])).rows[0];
 const twice=async(k,p)=>{const id=randomUUID(),first=await run(k,p,id);equal(first.reused,false,k+' first');equal(await run(k,p,id),{item:first.item,reused:true},k+' replay');return first.item;};
 const date=(await q("SELECT (date_trunc('month', now() AT TIME ZONE 'America/Fortaleza')-interval '1 month')::date::text period,(now() AT TIME ZONE 'America/Fortaleza')::date::text today,((now() AT TIME ZONE 'America/Fortaleza')::date+1)::text future")).rows[0];
 const year=Number(date.period.slice(0,4)),month=Number(date.period.slice(5,7));
 const category={company_id:ids.seller,kind:'financial_category',code:'REC',name:'Receita fictícia',direction:'receivable',accounting_reference:null,notes:null};
 await as(ids.owner);await reject(run('dimension_create',category),'40001');
 await db.exec("SET default_transaction_isolation TO 'serializable'");
 await as(ids.editor);await reject(run('dimension_create',category),'42501');await as(ids.owner);
 const req=randomUUID(),cat=(await run('dimension_create',category,req)).item.dimension_id;
 equal((await run('dimension_create',category,req)).item.dimension_id,cat);
 await reject(run('dimension_create',{...category,name:'alterada'},req),'P0891');
 const cost=(await twice('dimension_create',{...category,kind:'cost_center',code:'CUSTO',name:'Centro fictício',direction:null})).dimension_id;
 const profit=(await twice('dimension_create',{...category,kind:'profit_center',code:'RESULT',name:'Resultado fictício',direction:null})).dimension_id;
 const wrong=(await twice('dimension_create',{...category,company_id:ids.otherCompany})).dimension_id;
 const legacy=(await q('SELECT * FROM business.create_financial_obligation($1,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6,$7,$8::numeric,$9::date,$10::date,$11::integer,$12::uuid)',['receivable',ids.seller,ids.customer,null,null,'Receita fictícia','DOC-FICTICIO','100.01',date.period,date.today,1,randomUUID()])).rows[0];
 const obligation=legacy.obligation_id;check(obligation,'obrigação');
 const allocation={id:obligation,revision:0,competence_on:date.period,reason:'Rateio fictício',lines:[{category_id:cat,cost_center_id:cost,profit_center_id:profit,amount:'100.01'}]};
 await reject(run('allocation_create',{...allocation,lines:[{category_id:cat,amount:'100.00'}]}),'P0892');
 await reject(run('allocation_create',{...allocation,lines:[{category_id:wrong,amount:'100.01'}]}),'P0892');
 const ar=await twice('allocation_create',allocation);equal(ar.revision,1);
 const budget={company_id:ids.seller,year,revision:0,reason:'Previsão fictícia',lines:[{category_id:cat,month,amount:'120.00'}]};
 const br=await twice('budget_create',budget);equal(br.revision,1);
 await reject(run('budget_create',budget),'P0892');
 await reject(run('budget_create',{...budget,revision:1,lines:[...budget.lines,...budget.lines]}),'P0892');
 const account={company_id:ids.seller,code:'1',name:'Caixa fictício',kind:'asset'};
 const debit=(await twice('ledger_account',account)).id;
 const credit=(await twice('ledger_account',{...account,code:'2',name:'Receita fictícia',kind:'revenue'})).id;
 const foreign=(await twice('ledger_account',{...account,company_id:ids.otherCompany})).id;
 const entry={company_id:ids.seller,posted_on:date.period,description:'Registro fictício',source_reference:'DOC-FICTICIO',lines:[{account_id:debit,side:'debit',amount:'100.01'},{account_id:credit,side:'credit',amount:'100.01'}]};
 await reject(run('ledger_entry',{...entry,lines:[entry.lines[0],{...entry.lines[1],amount:'100.00'}]}),'P0892');
 await reject(run('ledger_entry',{...entry,lines:[entry.lines[0],{...entry.lines[1],account_id:foreign}]}),'P0892');
 await reject(run('ledger_entry',{...entry,posted_on:date.future}),'P0892');
 const original=(await twice('ledger_entry',entry)).id;equal(await count('business.ledger_entries'),1);
 const checklist={documents:true,reconciliation:true,allocations:true,budget:true,exceptions:true};
 const close={company_id:ids.seller,period_on:date.period,revision:0,status:'closed',reason:'Fechamento fictício',checklist};
 await reject(run('period_change',{...close,checklist:{...checklist,budget:false}}),'P0892');
 const first=await twice('period_change',close);equal(first.revision,1);
 const snapshot=async(id)=>(await q('SELECT snapshot FROM business.management_period_events WHERE id=$1',[id])).rows[0].snapshot;
 const snap=await snapshot(first.event_id);
 equal(snap.ledger.entry_count,1);equal(snap.ledger.reversal_count,0);equal(snap.ledger.debit,'100.01');equal(snap.ledger.credit,'100.01');equal(snap.receivable,'100.01');
 equal(snap.budget_revision,1);equal(snap.allocation_revisions.length,1);
 await reject(run('ledger_entry',entry),'P0892');
 await reject(run('allocation_create',{...allocation,revision:1}),'42501');
 await reject(run('budget_create',{...budget,revision:1,lines:[{...budget.lines[0],amount:'125.00'}]}),'42501');
 await reject(run('ledger_reverse',{id:original,posted_on:date.period,reason:'Estorno fechado'}),'P0892');
 const open=await twice('period_change',{...close,status:'open',revision:1,checklist:null,reason:'Reabertura fictícia'});equal(open.revision,2);
 const reverse=await twice('ledger_reverse',{id:original,posted_on:date.period,reason:'Estorno fictício'});
 await reject(run('ledger_reverse',{id:original,posted_on:date.period,reason:'Duplicado'}),'P0892');
 equal((await q('SELECT reversal_of FROM business.ledger_entries WHERE id=$1',[reverse.id])).rows[0].reversal_of,original);
 const second=await twice('period_change',{...close,revision:2});
 equal((await snapshot(second.event_id)).ledger.entry_count,2);equal((await snapshot(second.event_id)).ledger.reversal_count,1);equal((await snapshot(second.event_id)).ledger.debit,'200.02');
 equal(await snapshot(first.event_id),snap,'snapshot imutável');
 equal(await count('business.ledger_entries'),2);equal(await count('business.management_period_events'),3);
 await twice('dimension_deactivate',{id:profit,reason:'Inativação fictícia'});
 await reject(q('UPDATE business.ledger_entries SET description=$1 WHERE id=$2',['alterado',original]),'42501');
 await reject(q('DELETE FROM business.management_period_events WHERE id=$1',[first.event_id]),'42501');
 await reject(q('DELETE FROM business.management_command_receipts'),'42501');
 await as(ids.viewer);equal(await count('business.ledger_entries'),0);equal(await count('business.management_command_receipts'),0);await reject(run('ledger_account',account),'42501');
 await as(ids.other,ids.otherTenant);equal(await count('business.management_period_events'),0);await reject(run('ledger_entry',entry),'42501');
 await as(ids.owner);equal(await count('business.ledger_entries'),2);
 console.log('Controladoria e diário: '+checks+' verificações SQL isoladas aprovadas.');
} finally {await db.close();}
