// Operational simulation using production foundation migrations on disposable PGlite.
// No production connection, customer data, external calls, provider checkout or fiscal operation.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const db=new PGlite();await db.waitReady;
const ids=Object.fromEntries(['owner','editor','viewer','other','tenant','otherTenant','seller','customer','wrongCustomer','module','otherModule','institution','otherInstitution'].map((k,i)=>[k,'10000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]));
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
 for(const f of ['003-company-classifications.sql','004-institution-links.sql','010-crm.sql','011-catalog.sql','012-price-lists.sql','013-proposals.sql','014-proposal-workflow.sql','015-contracts.sql','016-contract-lifecycle.sql','017-contract-amendments.sql','018-license-rights.sql','019-license-allocations.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(readFileSync(path('050-hr-foundation.sql'),'utf8').split('CREATE TABLE business.hr_access_grants')[0].replace('BEGIN;',''));
 await db.exec(readFileSync(path('074-unified-commercial-offers.sql'),'utf8'));
 await db.exec(readFileSync(path('075-offer-contracting.sql'),'utf8'));
 await db.exec(readFileSync(path('084-commercial-command-receipts.sql'),'utf8'));
 await db.exec(readFileSync(path('085-contract-command-receipts.sql'),'utf8'));
 for(const f of ['020-finance-foundation.sql','021-financial-settlements.sql','022-treasury.sql','024-cashflow-reconciliation.sql','076-infinitepay-checkout.sql','077-infinitepay-confirmation.sql','078-infinitepay-contract-origin.sql'])await db.exec(readFileSync(path(f),'utf8'));
 const critical=readFileSync(path('069-critical-concurrency.sql'),'utf8').split('CREATE FUNCTION business.require_critical_serializable()')[1].split('CREATE TRIGGER stock_movement_serial')[0].split('CREATE TRIGGER financial_reversal_serial')[0];
 await db.exec('CREATE FUNCTION business.require_critical_serializable()'+critical);
 await db.exec(readFileSync(path('095-infinitepay-secure-reconciliation.sql'),'utf8'));
 await db.exec(`INSERT INTO public.modules VALUES ('${ids.module}'),('${ids.otherModule}'); INSERT INTO public.institutions VALUES ('${ids.institution}','Piloto Fictício','active'),('${ids.otherInstitution}','Outra instituição','active');
 INSERT INTO business.tenants(id,code,name,kind) VALUES ('${ids.tenant}','TST_COM','Ambiente Comercial Fictício','internal'),('${ids.otherTenant}','TST_EXT','Outro contexto','customer');
 INSERT INTO business.tenant_memberships(tenant_id,user_id,role) VALUES ('${ids.tenant}','${ids.owner}','owner'),('${ids.tenant}','${ids.editor}','registry_editor'),('${ids.tenant}','${ids.viewer}','registry_viewer'),('${ids.otherTenant}','${ids.other}','owner');
 INSERT INTO core.parties(id,tenant_id,kind,legal_name,cnpj_root,created_by) VALUES
 ('${ids.seller}','${ids.tenant}','PJ','Empresa Emissora Fictícia','12ABC345','${ids.owner}'),
 ('${ids.customer}','${ids.tenant}','PJ','Cliente Fictício','22ABC345','${ids.owner}'),
 ('${ids.wrongCustomer}','${ids.tenant}','PJ','Outro Cliente Fictício','32ABC345','${ids.owner}');
 INSERT INTO business.companies(tenant_id,party_id) VALUES ('${ids.tenant}','${ids.seller}');
 INSERT INTO business.party_roles(tenant_id,party_id,role) VALUES ('${ids.tenant}','${ids.customer}','customer');`);
 const run=async(k,p,id=randomUUID())=>(await q('SELECT * FROM business.run_contract_command($1,$2::uuid,$3::jsonb)',[k,id,JSON.stringify(p)])).rows[0];
 const twice=async(k,p)=>{const id=randomUUID(), first=await run(k,p,id);equal(first.reused,false,k+' initial');equal(await run(k,p,id),{item:first.item,reused:true},k+' retry');return first.item;};
 await db.exec(`INSERT INTO core.institution_links(tenant_id,institution_id,party_id,valid_from,created_by) VALUES ('${ids.tenant}','${ids.institution}','${ids.customer}',current_date,'${ids.owner}');`);

 await as(ids.owner);await db.exec("SET default_transaction_isolation TO 'serializable'");
 const day=(await q("SELECT (now() AT TIME ZONE 'America/Fortaleza')::date::text d,((now() AT TIME ZONE 'America/Fortaleza')::date+30)::text d30")).rows[0];
 const cat=(await cmd('category_create',{name:'Fictício'})).item.category_id;
 const item=(await cmd('item_create',{category_id:cat,kind:'service',name:'Serviço fictício',description:'Teste',unit:'unit'})).item.item_id;
 const list=(await cmd('list_create',{seller_id:ids.seller,name:'Tabela fictícia',segment:null,payment_terms:null})).item.list_id;
 await cmd('price_create',{list_id:list,item_id:item,unit_price:'100.01',valid_from:day.d,valid_until:null});
 const offer=(await run('offer_create',{seller_id:ids.seller,list_id:list,code:'FICTICIO',name:'Oferta fictícia',kind:'plan',scope_unit:'unit',min_quantity:1,max_quantity:1,valid_from:day.d,valid_until:day.d30,discount_bp:0,items:[{item_id:item,price_from:day.d,quantity:1,module_id:null,module_code:null}]})).item;
 const prop=(await run('offer_propose',{id:offer.offer_id,customer_id:ids.customer,quantity:1,coupon:''})).item;equal(prop.total,'100.01');
 let order;for(const [revision,status,reference] of [[1,'submitted',null],[2,'approved',null],[3,'issued',null],[4,'accepted','Aceite fictício'],[5,'converted',null]]){const r=await cmd('proposal_advance',{id:prop.proposal_id,revision,status,reference});if(status==='converted')order=r.item.order_id;}
 const reserve=(id=randomUUID())=>q('SELECT * FROM business.reserve_infinitepay_checkout($1,$2,$3)',[order,ids.seller,id]);
 const op=randomUUID(),checkout=(await reserve(op)).rows[0];equal(checkout.claimed,true);equal(String(checkout.amount_cents),'10001');
 equal((await reserve()).rows[0].claimed,false);equal((await reserve()).rows[0].checkout_url,null);
 equal(await count('business.infinitepay_checkouts'),1);
 const record=(amt=10001,tx='fixture-tx',req=randomUUID())=>q('SELECT * FROM business.record_infinitepay_confirmation($1,$2,$3,$4,$5,$6,$7,$8)',[checkout.checkout_id,tx,'fixture-slug',amt,10001,1,'pix',req]);
 equal((await record()).rows.length,0);
 await q('SELECT * FROM business.complete_infinitepay_checkout($1,$2,$3)',[checkout.checkout_id,'https://checkout.infinitepay.com.br/fixture',op]);
 equal((await reserve()).rows[0].checkout_url,'https://checkout.infinitepay.com.br/fixture');
 equal((await record(10000)).rows.length,0);
 const confirm=(await record()).rows[0].confirmation_id;equal((await record()).rows[0].confirmation_id,confirm);equal((await record(10001,'different')).rows.length,0);
 equal(await count('business.infinitepay_confirmations'),1);equal(await count('business.financial_settlements'),0);equal(await count('business.license_rights'),0);
 const candidates=()=>q('SELECT * FROM business.infinitepay_receivable($1,$2)',[ids.tenant,confirm]);equal((await candidates()).rows.length,0);
 const contract={order_id:order,payer_id:null,title:'Contrato fictício',contract_kind:'service',valid_from:day.d,valid_until:day.d30,payment_terms:'Teste',instrument_ref:'MINUTA-TESTE',notes:null};
 const cid=(await run('contract_create',contract)).item.contract_id;
 for(const [revision,status,reference,signed_on] of [[1,'submitted',null,null],[2,'approved',null,null],[3,'signed','Assinatura fictícia',day.d],[4,'active',null,null]])await run('contract_advance',{id:cid,revision,status,reference,signed_on});
 const obligation=async(contractId,revision,company,counterparty,amt,title)=> (await q('SELECT * FROM business.create_financial_obligation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', ['receivable',company,counterparty,contractId,revision,title,'Teste',amt,day.d,day.d,1,randomUUID()])).rows[0].obligation_id;
 const exact=await obligation(cid,5,null,null,null,'Recebível do contrato');
 const wrong=await obligation(null,null,ids.seller,ids.customer,'100.01','Avulso de mesmo valor');
 const getInstallment=async o=>(await q('SELECT id,revision,remaining::text FROM business.financial_installments WHERE obligation_id=$1',[o])).rows[0];
 const good=await getInstallment(exact),bad=await getInstallment(wrong);
 const candidate=(await candidates()).rows;equal(candidate.length,1);equal(candidate[0].installment_id,good.id);equal(String(candidate[0].amount_cents),'10001');
 const rec=(installment,fee=301,net=9700,req=randomUUID(),ref='Extrato fictício')=>q('SELECT * FROM business.reconcile_infinitepay($1,$2,$3,$4,$5,$6,$7,$8)',[confirm,installment,10001,fee,net,day.d,ref,req]);
 equal((await rec(bad.id)).rows.length,0);equal((await rec(good.id,301,9701)).rows.length,0);equal(await count('business.financial_settlements'),0);
 const req=randomUUID(),recId=(await rec(good.id,301,9700,req)).rows[0].reconciliation_id;
 equal((await rec(good.id,301,9700,req)).rows[0].reconciliation_id,recId);equal((await rec(good.id,301,9700)).rows[0].reconciliation_id,recId);
 equal((await rec(good.id,300,9701,req)).rows.length,0);
 equal(await count('business.financial_settlements'),1);equal(await count('business.infinitepay_reconciliations'),1);equal((await getInstallment(exact)).remaining,'0.00');equal((await getInstallment(wrong)).remaining,'100.01');
 const cash=(await q("SELECT id,gross_cash_amount::text,provider_fee::text,cash_amount::text FROM business.financial_settlement_cash")).rows[0];
 equal(cash.gross_cash_amount,'100.01');equal(cash.provider_fee,'3.01');equal(cash.cash_amount,'97.00');
 equal((await candidates()).rows.length,0);equal(await count('business.license_rights'),0);
 // Ordinary financial settlement cannot settle the same fully paid installment again.
 equal((await q('SELECT * FROM business.settle_financial_installment($1,$2,$3,0,0,0,$4,$5,$6,$7)',[good.id,2,'100.01',day.d,'pix','Outro lançamento',randomUUID()])).rows.length,0);
 const account=(await q('SELECT * FROM business.create_treasury_account($1,$2,$3,$4,$5,$6,$7)',[ids.seller,'Conta fictícia','bank',day.d,'0.00','Teste',randomUUID()])).rows[0].account_id;
 equal(await count('business.treasury_movements'),0);
 await q('SELECT * FROM business.link_treasury_settlement($1,$2,$3)',[cash.id,account,randomUUID()]);
 equal((await q('SELECT amount::text FROM business.treasury_movements')).rows[0].amount,'97.00');
 await q('SELECT * FROM business.reverse_financial_settlement($1,$2,$3,$4,$5)',[cash.id,2,day.d,'Estorno fictício',randomUUID()]);
 equal((await getInstallment(exact)).remaining,'100.01');
 equal((await q('SELECT sum(amount)::text total FROM business.treasury_movements')).rows[0].total,'0.00');
 equal((await candidates()).rows.length,0);equal(await count('business.infinitepay_reconciliations'),1);
 await as(ids.editor);equal((await candidates()).rows.length,0);equal((await rec(good.id)).rows.length,0);equal(await count('business.financial_settlement_cash'),0);
 await as(ids.other,ids.otherTenant);equal(await count('business.infinitepay_checkouts'),0);equal((await candidates()).rows.length,0);
 console.log('InfinitePay simulation:',checks,'SQL checks; exact order, separate equal-value receivable, gross 100.01 fee 3.01 net 97.00, no real funds.');
}finally{await db.close();}
