// Full paid business journey against 99 real migrations in an isolated PGlite database.
// No production connection. All identities, records, external responses and Master decisions are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {checkoutRoute} from '../src/infinitepay.js';
import {GUIDE_SQL} from '../src/implementation-guide.js';
import {PENDING_SQL} from '../src/pending-center.js';
import {guideSteps,validateGuide} from '../../../app/business/implementation-guide.js';
test('Homologação operacional: cadastro, pedido, contrato, provedor simulado, conciliação, decisão Master e revogação', {timeout:120000}, async()=>{
 const db=new PGlite();await db.waitReady;let checks=0,calls=0;
 const ids=Object.fromEntries(['master','editor','viewer','outsider','tenant','otherTenant','display','otherModule','otherInstitution'].map(k=>[k,randomUUID()]));
 ids.pilot='2a17b944-5d32-426a-b73d-8ae2a870db86'; // fixture only; hard-coded pilot policy.
 const q=(s,p=[])=>db.query(s,p), row=async(s,p=[]) => (await q(s,p)).rows[0];
 const eq=(a,b,m)=>{assert.deepEqual(a,b,m);checks++;};
 const ok=(a,m)=>{assert.ok(a,m);checks++;};
 const reject=async(p,condition)=>{await assert.rejects(p,condition);checks++;};
 const count=async(t)=>Number((await row('SELECT count(*) AS n FROM '+t)).n);
 const as=async(actor,tenant=ids.tenant)=>db.exec(`SET SESSION AUTHORIZATION anna_business_runtime; SELECT set_config('anna.actor_id','${actor}',false),set_config('anna.tenant_id','${tenant}',false)`);
 const reset=()=>db.exec('SET SESSION AUTHORIZATION postgres');
 const command=async(f,k,p,id=randomUUID())=>(await row('SELECT * FROM business.run_'+f+'_command($1,$2::uuid,$3::jsonb)',[k,id,JSON.stringify(p)]));
 const doCommand=async(f,k,p)=>{const id=randomUUID(),a=await command(f,k,p,id);eq(a.reused,false,k);eq(await command(f,k,p,id),{item:a.item,reused:true},k+' retry');return a.item;};
 const commercial=(k,p)=>doCommand('commercial',k,p), contract=(k,p)=>doCommand('contract',k,p);
 const guide=async(company=null)=>validateGuide((await row(GUIDE_SQL,[ids.tenant,company])).data,company);
 const pending=async(category)=> (await row(PENDING_SQL,[ids.tenant,category,'','',0])).data;
 try{
  await db.exec("SET TIME ZONE 'America/Fortaleza'; SET default_transaction_isolation TO 'serializable'; CREATE ROLE anna_business_runtime LOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER; CREATE ROLE authenticated NOLOGIN; CREATE TABLE public.app_users(id uuid PRIMARY KEY); CREATE TABLE public.platform_admins(user_id uuid PRIMARY KEY REFERENCES public.app_users); CREATE TABLE public.institution_groups(id uuid PRIMARY KEY,name text); CREATE TABLE public.institutions(id uuid PRIMARY KEY,name text,status text,client_code text,organization_kind text,parent_institution_id uuid,group_id uuid); CREATE TABLE public.modules(id uuid PRIMARY KEY,code text,status text); CREATE TABLE public.institution_modules(institution_id uuid,module_id uuid,enabled boolean,PRIMARY KEY(institution_id,module_id));");
  const dir=new URL('../../../app/business/db/',import.meta.url), migrations=readdirSync(dir).filter(f=>/^\d{3}-.+\.sql$/.test(f)).sort();
  eq(migrations.length,99);
  for(const f of migrations){await db.exec(readFileSync(new URL(f,dir),'utf8'));if(f==='002-registry-write.sql')await db.exec(readFileSync(new URL('../provisioning.example.sql',import.meta.url),'utf8'));}
  for(const u of [ids.master,ids.editor,ids.viewer,ids.outsider])await q('INSERT INTO public.app_users VALUES ($1)',[u]);
  await q('INSERT INTO public.platform_admins VALUES ($1)',[ids.master]);
  await q("INSERT INTO public.institutions(id,name,status) VALUES ($1,'Piloto fictício','active'),($2,'Outra organização fictícia','active')",[ids.pilot,ids.otherInstitution]);
  await q("INSERT INTO public.modules VALUES ($1,'anna-display','available'),($2,'other','available')",[ids.display,ids.otherModule]);
  await q("INSERT INTO public.institution_modules VALUES ($1,$2,true)",[ids.otherInstitution,ids.otherModule]);
  await q("INSERT INTO business.tenants(id,code,name,kind) VALUES ($1,'HOMOLOG','Teste isolado','internal'),($2,'OUTRO','Outra organização','customer')",[ids.tenant,ids.otherTenant]);
  for(const [t,u,r] of [[ids.tenant,ids.master,'owner'],[ids.tenant,ids.editor,'registry_editor'],[ids.tenant,ids.viewer,'registry_viewer'],[ids.otherTenant,ids.outsider,'owner']])await q('INSERT INTO business.tenant_memberships(tenant_id,user_id,role) VALUES ($1,$2,$3)',[t,u,r]);
  await as(ids.master);
  eq((await guide()).companies.length,0);
  eq(guideSteps(await guide())[0].status,'missing');
  const createParty=(name,root)=>row("SELECT * FROM business.create_party('PJ',$1,NULL,NULL,$2,$3::uuid)",[name,root,randomUUID()]);
  await as(ids.viewer);await reject(createParty('Negado','12ABC345'),e=>e.code==='42501');
  await as(ids.master);
  const seller=(await createParty('Emissora fictícia','12ABC345')).party_id;
  const customer=(await createParty('Cliente fictício','22ABC345')).party_id;
  const classify=(id,kind)=>row('SELECT * FROM business.add_classification($1,$2,$3)',[id,kind,randomUUID()]);
  eq((await classify(seller,'own_company')).inserted,true);
  eq((await classify(seller,'own_company')).inserted,false);
  eq((await classify(customer,'customer')).inserted,true);
  const cnpj=(await row("SELECT '12ABC3450001'||lpad(n::text,2,'0') AS cnpj FROM generate_series(0,99) n WHERE core.valid_cnpj('12ABC3450001'||lpad(n::text,2,'0'))")).cnpj;
  ok((await row("SELECT * FROM business.create_establishment($1,$2,'Matriz fictícia','matrix',$3)",[seller,cnpj,randomUUID()])).establishment_id);
  ok((await row('SELECT * FROM business.link_institution($1,$2,NULL,$3)',[ids.pilot,customer,randomUUID()])).link_id);
  eq((await guide(seller)).evidence.matrices,1);
  const day=await row("SELECT current_date::text d,(current_date+30)::text d30");
  const category=(await commercial('category_create',{name:'Licenças fictícias'})).category_id;
  const item=(await commercial('item_create',{category_id:category,kind:'license',name:'Display fictício',description:'Ensaio',unit:'institution'})).item_id;
  const list=(await commercial('list_create',{seller_id:seller,name:'Tabela fictícia',segment:null,payment_terms:null})).list_id;
  await commercial('price_create',{list_id:list,item_id:item,unit_price:'100.01',valid_from:day.d,valid_until:null});
  const offer=(await contract('offer_create',{seller_id:seller,list_id:list,code:'HOMOLOG',name:'Plano fictício',kind:'plan',scope_unit:'institution',min_quantity:1,max_quantity:1,valid_from:day.d,valid_until:day.d30,discount_bp:0,items:[{item_id:item,price_from:day.d,quantity:1,module_id:ids.display,module_code:'anna-display'}]})).offer_id;
  const proposal=await contract('offer_propose',{id:offer,customer_id:customer,quantity:1,coupon:''});eq(proposal.total,'100.01');
  let order;
  for(const [revision,status,reference] of [[1,'submitted',null],[2,'approved',null],[3,'issued',null],[4,'accepted','Aceite fictício'],[5,'converted',null]]){const result=await commercial('proposal_advance',{id:proposal.proposal_id,revision,status,reference});if(status==='converted')order=result.order_id;}
  ok((await pending('contracts')).items.some(x=>x.target_id===order&&x.kind==='order_without_contract'));
  // Real API route using actual database SQL, with a local mock as the ONLY transport.
  const env={INFINITEPAY_API_KEY:'fixture-only',INFINITEPAY_HANDLE:'fictional-merchant',INFINITEPAY_SELLER_ID:seller,INFINITEPAY_LIVE_CREATE:'true'};
  let paid=false,amount=10001;
  const fetcher=async(url,options)=>{
   calls++;const b=JSON.parse(options.body);
   eq(options.method,'POST');eq(b.handle,env.INFINITEPAY_HANDLE);
   if(url==='https://api.checkout.infinitepay.io/links'){eq(b.items[0].price,10001);return new Response(JSON.stringify({url:'https://checkout.infinitepay.com.br/ficticio'}));}
   if(url==='https://api.checkout.infinitepay.io/payment_check'){eq(b.transaction_nsu,'nsu-ficticio');return new Response(JSON.stringify({success:true,paid,amount,paid_amount:amount,installments:1,capture_method:'pix'}));}
   throw Error('Unexpected endpoint in isolated fixture');
  };
  const call=(path,payload,overrides={})=>checkoutRoute({path,request:new Request('https://fixture.invalid'+path,{method:'POST'}),env:{...env,...overrides},sql:db,tenant:ids.tenant,user:ids.master,execute:async(_s,_t,_u,sql,params)=>({role:'owner',rows:(await q(sql,params)).rows}),body:async()=>payload,fail:(status,message)=>{throw Object.assign(Error(message),{status});},send:(body,status=200)=>({body,status}),fetcher});
  const start={confirmed:true,request_id:randomUUID()},checkoutPath='/v1/infinitepay-checkouts/'+order;
  await reject(call(checkoutPath,start,{INFINITEPAY_LIVE_CREATE:'false'}),{status:503});eq(calls,0);
  const ck=await call(checkoutPath,start);eq(ck.status,201);const checkout=ck.body.item.checkout_id;eq((await call(checkoutPath,start)).status,200);eq(calls,1);
  const cid=(await contract('contract_create',{order_id:order,payer_id:null,title:'Contrato fictício',contract_kind:'license',valid_from:day.d,valid_until:day.d30,payment_terms:'Teste',instrument_ref:'SIMULACAO',notes:null})).contract_id;
  for(const [revision,status,reference,signed_on] of [[1,'submitted',null,null],[2,'approved',null,null],[3,'signed','Assinatura fictícia',day.d],[4,'active',null,null]])await contract('contract_advance',{id:cid,revision,status,reference,signed_on});
  const line=(await row('SELECT id FROM business.proposal_lines WHERE proposal_id=$1',[proposal.proposal_id])).id;
  const registration='SELECT * FROM business.register_commercial_institution_right($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::uuid,$6,$7::uuid[],$8::uuid)',reg=[cid,line,ids.pilot,1,ids.display,'anna-display',[ids.pilot],randomUUID()];
  eq((await q(registration,reg)).rows.length,0,'unpaid license blocked');
  const confirmPath='/v1/infinitepay-checkouts/'+checkout+'/confirm',confirm={confirmed:true,request_id:randomUUID(),transaction_nsu:'nsu-ficticio',slug:'slug-ficticio'};
  await reject(call(confirmPath,confirm),{status:409});paid=true;amount=10000;await reject(call(confirmPath,confirm),{status:503});eq(await count('business.infinitepay_confirmations'),0);
  amount=10001;const confirmation=(await call(confirmPath,confirm)).body.item.confirmation_id;eq((await call(confirmPath,confirm)).body.reused,true);eq(calls,4);
  eq(await count('business.financial_settlements'),0);eq(await count('business.license_rights'),0);
  const obligation=(await row('SELECT * FROM business.create_financial_obligation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',['receivable',null,null,cid,5,'Recebível fictício','Teste',null,day.d,day.d,1,randomUUID()])).obligation_id;
  const installment=(await row('SELECT id FROM business.financial_installments WHERE obligation_id=$1',[obligation])).id;
  const reconPath='/v1/infinitepay-checkouts/'+confirmation+'/reconcile',recon={confirmed:true,request_id:randomUUID(),installment_id:installment,gross_cents:10001,fee_cents:301,net_cents:9700,settled_on:day.d,reference:'Extrato fictício'};
  await reject(call(reconPath,{...recon,net_cents:9701}),{status:400});await reject(call(reconPath,{...recon,installment_id:randomUUID()}),{status:409});
  const result=await call(reconPath,recon);eq(result.status,201);eq((await call(reconPath,recon)).body.item,result.body.item);
  eq(await count('business.financial_settlements'),1);
  eq(await row('SELECT gross_cash_amount::text,provider_fee::text,cash_amount::text FROM business.financial_settlement_cash'),{gross_cash_amount:'100.01',provider_fee:'3.01',cash_amount:'97.00'});
  eq((await guide(seller)).evidence.reconciliations,1);
  eq((await pending('integrations')).filtered_total,0);
  await as(ids.editor);eq((await q(registration,reg)).rows.length,0);
  await as(ids.master);eq((await q(registration,[...reg.slice(0,2),ids.otherInstitution,...reg.slice(3,6),[ids.otherInstitution],randomUUID()])).rows.length,0);
  const entitlement=(await q(registration,reg)).rows[0];ok(entitlement?.allocation_id);eq((await q(registration,reg)).rows[0].reused,true);
  eq(guideSteps(await guide(seller))[8].status,'review');
  const master='SELECT * FROM business.master_decide_commercial($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::uuid)',decision=[ids.master,entitlement.allocation_id,ids.pilot,'approve','Aceite exclusivamente fictício',randomUUID()];
  await reject(q(master,decision),e=>e.code==='42501');
  await reset();eq(await count('business.master_commercial_candidates'),1);eq(await count('business.master_commercial_active'),0);
  eq((await q(master,[ids.editor,...decision.slice(1)])).rows.length,0);
  ok((await q(master,decision)).rows[0].decision_id);eq((await q(master,decision)).rows[0].reused,true);
  eq(await count('business.master_commercial_active'),1);
  const screen='SELECT business.master_display_screen_allowed($1,$2,$3) AS allowed',channel=randomUUID(),screenId=randomUUID();
  eq((await row(screen,[ids.pilot,channel,screenId])).allowed,true);eq((await row(screen,[ids.otherInstitution,channel,screenId])).allowed,false);
  eq(await count('public.institution_modules'),1); // unrelated explicit grant remains unchanged.
  ok((await q(master,[...decision.slice(0,3),'revoke','Revogação fictícia',randomUUID()])).rows[0].decision_id);
  eq(await count('business.master_commercial_active'),0);eq((await row(screen,[ids.pilot,channel,screenId])).allowed,false);
  eq(await count('business.master_commercial_decisions'),2);eq(await count('business.connect_events'),3);eq(await count('business.connect_local_receipts'),3);
  eq(await row('SELECT institution_id,module_id,enabled FROM public.institution_modules'),{institution_id:ids.otherInstitution,module_id:ids.otherModule,enabled:true});
  await as(ids.outsider,ids.otherTenant);eq(await count('business.commercial_orders'),0);eq(await count('business.financial_settlements'),0);
  await as(ids.master);eq(await count('business.fiscal_documents'),0);eq(await count('business.financial_settlements'),1);eq(calls,4);
  console.log('Homologação integral isolada: '+checks+' verificações, '+calls+' chamadas exclusivamente simuladas, 0 emissões fiscais, concessão Master simulada e revogada.');
 }finally{await db.close();}
});
