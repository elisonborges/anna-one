// Financial lifecycle on disposable PGlite; no banking or actual payments.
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
 CREATE TABLE public.institutions(id uuid PRIMARY KEY,name text,status text); CREATE TABLE public.modules(id uuid PRIMARY KEY);
 CREATE TABLE public.platform_admins(user_id uuid PRIMARY KEY REFERENCES public.app_users);
 INSERT INTO public.app_users VALUES ('${ids.owner}'),('${ids.editor}'),('${ids.viewer}'),('${ids.other}');`);
 for(const f of ['001-foundation.sql','002-registry-write.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(readFileSync(new URL('../provisioning.example.sql',import.meta.url),'utf8'));
 for(const f of ['003-company-classifications.sql','004-institution-links.sql','010-crm.sql','011-catalog.sql','012-price-lists.sql','013-proposals.sql','014-proposal-workflow.sql','015-contracts.sql','016-contract-lifecycle.sql','017-contract-amendments.sql','020-finance-foundation.sql','021-financial-settlements.sql','022-treasury.sql','023-finance-recurring.sql','024-cashflow-reconciliation.sql'])await db.exec(readFileSync(path(f),'utf8'));
 const critical=readFileSync(path('069-critical-concurrency.sql'),'utf8').split('CREATE FUNCTION business.require_critical_serializable()')[1].split('CREATE TRIGGER stock_movement_serial')[0];
 await db.exec('CREATE FUNCTION business.require_critical_serializable()'+critical);
 await db.exec(readFileSync(path('086-financial-command-receipts.sql'),'utf8'));
 await db.exec(readFileSync(path('050-hr-foundation.sql'),'utf8').split('CREATE TABLE business.hr_access_grants')[0].replace('BEGIN;',''));
 for(const f of ['074-unified-commercial-offers.sql','075-offer-contracting.sql','076-infinitepay-checkout.sql','077-infinitepay-confirmation.sql','078-infinitepay-contract-origin.sql','095-infinitepay-secure-reconciliation.sql'])await db.exec(readFileSync(path(f),'utf8'));

 await db.exec(`INSERT INTO business.tenants(id,code,name,kind) VALUES ('${ids.tenant}','TST_COM','Ambiente Comercial Fictício','internal'),('${ids.otherTenant}','TST_EXT','Outro contexto','customer');
 INSERT INTO business.tenant_memberships(tenant_id,user_id,role) VALUES ('${ids.tenant}','${ids.owner}','owner'),('${ids.tenant}','${ids.editor}','registry_editor'),('${ids.tenant}','${ids.viewer}','registry_viewer'),('${ids.otherTenant}','${ids.other}','owner');
 INSERT INTO core.parties(id,tenant_id,kind,legal_name,cnpj_root,created_by) VALUES
 ('${ids.seller}','${ids.tenant}','PJ','Empresa Emissora Fictícia','12ABC345','${ids.owner}'),
 ('${ids.customer}','${ids.tenant}','PJ','Cliente Fictício','22ABC345','${ids.owner}'),
 ('${ids.wrongCustomer}','${ids.tenant}','PJ','Outro Cliente Fictício','32ABC345','${ids.owner}'),('${ids.otherCompany}','${ids.tenant}','PJ','Outra empresa fictícia','42ABC345','${ids.owner}');
 INSERT INTO business.companies(tenant_id,party_id) VALUES ('${ids.tenant}','${ids.seller}'),('${ids.tenant}','${ids.otherCompany}');
 INSERT INTO business.party_roles(tenant_id,party_id,role) VALUES ('${ids.tenant}','${ids.customer}','customer');`);

 const run=async(k,p,id=randomUUID())=>(await q('SELECT * FROM business.run_financial_command($1,$2::uuid,$3::jsonb)',[k,id,JSON.stringify(p)])).rows[0];
 const twice=async(k,p)=>{const id=randomUUID(),first=await run(k,p,id);equal(first.reused,false,k+' first');equal(await run(k,p,id),{item:first.item,reused:true},k+' replay');return first.item;};
 await as(ids.owner);
 const now=(await q("SELECT (now() AT TIME ZONE 'America/Fortaleza')::date::text d,((now() AT TIME ZONE 'America/Fortaleza')::date-1)::text prev,((now() AT TIME ZONE 'America/Fortaleza')::date+30)::text future")).rows[0];
 const obligation={direction:'receivable',company_id:ids.seller,counterparty_id:ids.customer,contract_id:null,revision:null,title:'Recebimento fictício',reference:'DOC-FICTICIO-01',amount:'100.01',issued_on:now.prev,first_due:now.d,count:3};
 await reject(run('obligation_create',obligation),'40001');
 await db.exec("SET default_transaction_isolation TO 'serializable'");
 // Native implementation returned no receipt after a successful retry; new guard must recover exactly.
 await db.exec('BEGIN');
 const oldId=randomUUID(),oldArgs=['receivable',ids.seller,ids.customer,null,null,'Legado fictício','LEGADO','100.01',now.prev,now.d,3,oldId];
 const oldSQL='SELECT * FROM business.create_financial_obligation($1,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6,$7,$8::numeric,$9::date,$10::date,$11::integer,$12::uuid)';
 equal((await q(oldSQL,oldArgs)).rows.length,1,'legacy first');equal((await q(oldSQL,oldArgs)).rows.length,0,'legacy no receipt on repeated request');await db.exec('ROLLBACK');
 await as(ids.editor);await reject(run('obligation_create',obligation),'42501');await as(ids.owner);
 const request=randomUUID(),one=await run('obligation_create',obligation,request);
 equal((await run('obligation_create',obligation,request)).item,one.item);
 await reject(run('obligation_create',{...obligation,amount:'100.02'},request),'P0861');
 await reject(run('account_create',{},request),'P0861');
 const oid=one.item.obligation_id;
 const installments=(await q('SELECT id,amount::text,remaining::text,revision FROM business.financial_installments WHERE obligation_id=$1 ORDER BY installment_no',[oid])).rows;
 equal(installments.map(x=>x.amount),['33.33','33.33','33.35'],'rounding exact');
 equal((await q('SELECT sum(amount)::text total FROM business.financial_installments WHERE obligation_id=$1',[oid])).rows[0].total,'100.01');
 const i=installments[0];
 const settlement={id:i.id,revision:1,principal:'20.00',discount:'2.00',interest:'0.50',fine:'0.25',settled_on:now.d,method:'pix',reference:'BAIXA-FICTICIA'};
 await reject(run('settlement_create',{...settlement,principal:'40.00'}),'P0862');
 await reject(run('settlement_create',{...settlement,discount:'21.00'}),'P0862');
 const paid=await twice('settlement_create',settlement);
 equal((await q('SELECT cash_amount::text FROM business.financial_settlements WHERE id=$1',[paid.settlement_id])).rows[0].cash_amount,'18.75');
 equal((await q('SELECT remaining::text,status,revision FROM business.financial_installments WHERE id=$1',[i.id])).rows[0],{remaining:'13.33',status:'partial',revision:2});
 await reject(run('settlement_create',settlement),'P0862');
 const acc={company_id:ids.seller,name:'Banco Fictício',kind:'bank',opening_on:now.prev,opening_balance:'100.00',reference:'ABERTURA-FICTICIA'};
 const a=await twice('account_create',acc),b=await twice('account_create',{...acc,name:'Caixa Fictício',kind:'cash',opening_balance:'0.00'}),other=await twice('account_create',{...acc,company_id:ids.otherCompany,name:'Conta de terceiro fictícia'});
 await reject(run('settlement_link',{settlement_id:paid.settlement_id,account_id:other.account_id}),'P0862');
 await twice('settlement_link',{settlement_id:paid.settlement_id,account_id:a.account_id});
 await reject(run('settlement_link',{settlement_id:paid.settlement_id,account_id:b.account_id}),'P0862');
 const transfer={source_id:a.account_id,destination_id:b.account_id,amount:'10.00',occurred_on:now.d,reference:'TRANSF-FICTICIA'};
 await reject(run('transfer_create',{...transfer,destination_id:other.account_id}),'P0862');
 const t=await twice('transfer_create',transfer);
 equal((await q('SELECT sum(amount)::text total FROM business.treasury_movements WHERE source_id=$1',[t.transfer_id])).rows[0].total,'0.00','internal transfer nets to zero');
 const balances=async()=> (await q('SELECT a.name,(a.opening_balance+coalesce(sum(m.amount),0))::text AS balance FROM business.treasury_accounts a LEFT JOIN business.treasury_movements m ON a.id=m.account_id AND a.tenant_id=m.tenant_id WHERE a.company_id=$1 GROUP BY a.id ORDER BY a.name',[ids.seller])).rows;
 equal(await balances(),[{name:'Banco Fictício',balance:'108.75'},{name:'Caixa Fictício',balance:'10.00'}]);
 const rec={account_id:a.account_id,source_id:paid.settlement_id,kind:'settlement',statement_date:now.d,statement_amount:'18.75',statement_ref:'EXTRATO-FICTICIO-1',note:null};
 await reject(run('reconcile',{...rec,statement_amount:'18.70'}),'P0862');
 const diff=await twice('reconcile',{...rec,statement_amount:'18.70',note:'Divergência fictícia de cinco centavos'});
 equal((await q('SELECT result FROM business.treasury_reconciliations WHERE id=$1',[diff.reconciliation_id])).rows[0].result,'difference');
 await reject(run('reconcile',rec),'P0862');
 await twice('reconciliation_void',{reconciliation_id:diff.reconciliation_id,reason:'Revisão documental fictícia'});
 const corrected=await twice('reconcile',rec);
 equal((await q('SELECT result FROM business.treasury_reconciliations WHERE id=$1',[corrected.reconciliation_id])).rows[0].result,'matched');
 // Reversals leave prior review history, restore principal and create opposite movement.
 await twice('settlement_reverse',{id:paid.settlement_id,revision:2,reversed_on:now.d,reason:'Estorno fictício'});
 equal((await q('SELECT remaining::text,status,revision FROM business.financial_installments WHERE id=$1',[i.id])).rows[0],{remaining:'33.33',status:'open',revision:3});
 equal(await balances(),[{name:'Banco Fictício',balance:'90.00'},{name:'Caixa Fictício',balance:'10.00'}]);
 await twice('reconcile',{...rec,kind:'reversal',statement_amount:'-18.75',statement_ref:'EXTRATO-FICTICIO-ESTORNO'});
 const noncash={...settlement,revision:3,principal:'5.00',discount:'5.00',interest:'0',fine:'0',method:'non_cash',reference:'DESCONTO-FICTICIO'};
 await reject(run('settlement_create',{...noncash,method:'pix'}),'P0862');
 const discounted=await twice('settlement_create',noncash);
 await reject(run('settlement_link',{settlement_id:discounted.settlement_id,account_id:a.account_id}),'P0862');
 // Renegotiation preserves historical obligations and generates only the remaining principal.
 const reneg={obligation_id:oid,expected:'95.01',first_due:now.future,count:2,reason:'Renegociação fictícia',reference:'RENEG-FICTICIA'};
 await reject(run('renegotiate',{...reneg,expected:'100.01'}),'P0862');
 const rr=await twice('renegotiate',reneg);
 equal((await q('SELECT amount::text FROM business.financial_installments WHERE obligation_id=$1 ORDER BY installment_no',[rr.obligation_id])).rows.map(x=>x.amount),['47.50','47.51']);
 equal((await q('SELECT sum(remaining)::text total FROM business.financial_installments WHERE obligation_id=$1',[oid])).rows[0].total,'0.00');
 await reject(run('settlement_reverse',{id:discounted.settlement_id,revision:5,reversed_on:now.d,reason:'Estorno após substituição'}),'P0862');
 // Payables and monthly recurrence, no generated bank actions.
 const rule=await twice('recurring_create',{direction:'payable',company_id:ids.seller,counterparty_id:ids.customer,title:'Serviço fictício mensal',reference:'REC-FICTICIA',amount:'50.00',first_due:now.d,periods:3});
 const occur={rule_id:rule.rule_id,period_no:1,issued_on:now.prev};
 await reject(run('recurring_generate',{...occur,period_no:2}),'P0862');
 const f1=await twice('recurring_generate',occur),f2=await twice('recurring_generate',{...occur,period_no:2});
 await twice('recurring_close',{rule_id:rule.rule_id,reason:'Encerramento fictício'});
 await reject(run('recurring_generate',{...occur,period_no:3}),'P0862');
 const payable=(await q('SELECT id,revision FROM business.financial_installments WHERE obligation_id=$1',[f1.obligation_id])).rows[0];
 const paidOut=await twice('settlement_create',{id:payable.id,revision:payable.revision,principal:'10.00',discount:'0',interest:'0',fine:'0',settled_on:now.d,method:'transfer',reference:'PAGAMENTO-FICTICIO'});
 await twice('settlement_link',{settlement_id:paidOut.settlement_id,account_id:a.account_id});
 equal((await q('SELECT amount::text FROM business.treasury_movements WHERE source_id=$1',[paidOut.settlement_id])).rows[0].amount,'-10.00','payable outflow sign');
 equal(await balances(),[{name:'Banco Fictício',balance:'80.00'},{name:'Caixa Fictício',balance:'10.00'}]);
 // Exercise the actual dashboard SQL, rather than reimplementing its aggregates.
 const api=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');
 const dashboardQuery=api.split("if(path==='/v1/finance-dashboard'&&request.method==='GET')")[1].split('execute(sql,tenant,user,`')[1].split('`,[tenant])')[0];
 const cashQuery=api.split("if(path==='/v1/cashflow'&&request.method==='GET')")[1].split('execute(sql,tenant,user,`')[1].split('`,[tenant])')[0];
 const dashboard=(await q(dashboardQuery,[ids.tenant])).rows[0].dashboard.companies.find(c=>c.id===ids.seller);
 const cash=(await q(cashQuery,[ids.tenant])).rows[0].data.companies.find(c=>c.id===ids.seller);
 equal(dashboard.receivable,'95.01');equal(dashboard.payable,'90.00');equal(dashboard.balance,'90.00');equal(cash.balance,'90.00');
 equal(dashboard.actual_in,'18.75');equal(dashboard.actual_out,'28.75');equal(dashboard.renegotiations,1);
 await as(ids.viewer);await reject(run('recurring_generate',occur),'42501');equal(await count('business.financial_obligations'),0);
 await as(ids.other,ids.otherTenant);await reject(run('obligation_create',obligation),'42501');equal(await count('business.treasury_accounts'),0);
 await db.exec('SET SESSION AUTHORIZATION postgres');
 equal(await count('business.financial_obligations'),4);equal(await count('business.treasury_transfers'),1);
 const receipt=(await q('SELECT fingerprint,result::text FROM business.financial_command_receipts WHERE request_id=$1',[request])).rows[0];
 equal(receipt.fingerprint.length,64);check(!receipt.result.includes('DOC-FICTICIO')&&!receipt.result.includes('100.01'),'receipt contains no sensitive financial payload');
 console.log('Ciclo financeiro SQL 086: '+checks+' verificações fictícias aprovadas.');
}finally{await db.close();}
