// RH, DP e folha agregada em ambiente isolado; no banking or actual payments.
// No production connection, customer data, external calls, provider checkout or fiscal operation.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const db=new PGlite();await db.waitReady;
const ids=Object.fromEntries(['owner','editor','viewer','other','tenant','otherTenant','seller','customer','wrongCustomer','otherCompany','worker','accountant'].map((k,i)=>[k,'10000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]));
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
 INSERT INTO public.app_users VALUES ('${ids.owner}'),('${ids.editor}'),('${ids.viewer}'),('${ids.other}'),('${ids.accountant}');`);
 for(const f of ['001-foundation.sql','002-registry-write.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(readFileSync(new URL('../provisioning.example.sql',import.meta.url),'utf8'));
 for(const f of ['003-company-classifications.sql','004-institution-links.sql','010-crm.sql','011-catalog.sql','012-price-lists.sql','013-proposals.sql','014-proposal-workflow.sql','015-contracts.sql','016-contract-lifecycle.sql','017-contract-amendments.sql','020-finance-foundation.sql','021-financial-settlements.sql','022-treasury.sql','023-finance-recurring.sql','024-cashflow-reconciliation.sql'])await db.exec(readFileSync(path(f),'utf8'));
 const critical=readFileSync(path('069-critical-concurrency.sql'),'utf8').split('CREATE FUNCTION business.require_critical_serializable()')[1].split('CREATE TRIGGER stock_movement_serial')[0];
 await db.exec('CREATE FUNCTION business.require_critical_serializable()'+critical);
 for(const f of ['030-ged-foundation.sql','031-ged-versions.sql','044-portal-grants.sql','045-portal-publications.sql','046-accounting-center.sql','050-hr-foundation.sql','051-dp-administration.sql','052-payroll-import.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(readFileSync(path('090-personnel-command-receipts.sql'),'utf8'));
 await db.exec(`INSERT INTO business.tenants(id,code,name,kind) VALUES ('${ids.tenant}','TST_COM','Ambiente Comercial Fictício','internal'),('${ids.otherTenant}','TST_EXT','Outro contexto','customer');
 INSERT INTO business.tenant_memberships(tenant_id,user_id,role) VALUES ('${ids.tenant}','${ids.owner}','owner'),('${ids.tenant}','${ids.editor}','registry_editor'),('${ids.tenant}','${ids.viewer}','registry_viewer'),('${ids.otherTenant}','${ids.other}','owner');
 INSERT INTO core.parties(id,tenant_id,kind,legal_name,cnpj_root,created_by) VALUES
 ('${ids.seller}','${ids.tenant}','PJ','Empresa Emissora Fictícia','12ABC345','${ids.owner}'),
 ('${ids.customer}','${ids.tenant}','PJ','Cliente Fictício','22ABC345','${ids.owner}'),
 ('${ids.wrongCustomer}','${ids.tenant}','PJ','Outro Cliente Fictício','32ABC345','${ids.owner}'),('${ids.otherCompany}','${ids.tenant}','PJ','Outra empresa fictícia','42ABC345','${ids.owner}');
 INSERT INTO core.parties(id,tenant_id,kind,legal_name,created_by) VALUES ('${ids.worker}','${ids.tenant}','PF','Pessoa fictícia','${ids.owner}');
 INSERT INTO business.companies(tenant_id,party_id) VALUES ('${ids.tenant}','${ids.seller}'),('${ids.tenant}','${ids.otherCompany}');
 INSERT INTO business.party_roles(tenant_id,party_id,role) VALUES ('${ids.tenant}','${ids.customer}','customer');`);


 const run=async(k,p,id=randomUUID())=>(await q('SELECT * FROM business.run_personnel_command($1,$2::uuid,$3::jsonb)',[k,id,JSON.stringify(p)])).rows[0];
 const twice=async(k,p)=>{const id=randomUUID(),first=await run(k,p,id);equal(first.reused,false,k+' first');equal(await run(k,p,id),{item:first.item,reused:true},k+' replay');return first.item;};
 const date=(await q("SELECT (now() AT TIME ZONE 'America/Fortaleza')::date::text today,((now() AT TIME ZONE 'America/Fortaleza')::date-30)::text prior,((now() AT TIME ZONE 'America/Fortaleza')::date-2)::text past,((now() AT TIME ZONE 'America/Fortaleza')::date+5)::text future,(date_trunc('month',now() AT TIME ZONE 'America/Fortaleza'))::date::text AS competence")).rows[0];
 const grant={company_id:ids.seller,user_id:ids.owner,reason:'Concessão fictícia'};
 await as(ids.owner);await reject(run('hr_grant',grant),'40001');await db.exec("SET default_transaction_isolation TO 'serializable'");
 const position={company_id:ids.seller,code:'P1',title:'Cargo fictício',department:'Setor fictício'};
 await reject(run('hr_position',position),'42501');await twice('hr_grant',grant);
 const editorGrant=(await twice('hr_grant',{...grant,user_id:ids.editor})).id;
 const positionId=(await twice('hr_position',position)).id;
 const position2=(await twice('hr_position',{...position,code:'P2',title:'Outro cargo fictício'})).id;
 await as(ids.editor);const rel={company_id:ids.seller,party_id:ids.worker,position_id:positionId,reference:'VINC-TESTE',kind:'clt',start_on:date.prior};
 await reject(run('hr_relationship',{...rel,party_id:ids.customer}),'P0902');
 await reject(run('hr_position',{...position,company_id:ids.otherCompany}),'42501');
 const relationship=(await twice('hr_relationship',rel)).id;
 const prof={id:relationship,effective_on:date.prior,work_model:'onsite',weekly_minutes:2400,schedule_label:'Escala fictícia',reference:'PERFIL-1'};
 const replayId=randomUUID();const pr=(await run('dp_profile',prof,replayId)).item.profile_id;equal((await run('dp_profile',prof,replayId)).item.profile_id,pr);
 await reject(run('dp_profile',{...prof,weekly_minutes:2000},replayId),'P0901');
 const assignment=(await twice('dp_assignment',{id:relationship,kind:'equipment',label:'Equipamento fictício',reference:'EQ-TESTE',start_on:date.prior})).assignment_id;
 const absence=(await twice('dp_absence',{id:relationship,kind:'vacation',start_on:date.past,end_on:date.today,reference:'FERIAS-TESTE'})).absence_id;
 await reject(run('dp_absence',{id:relationship,kind:'vacation',start_on:date.past,end_on:date.future,reference:'SOBREPOSTO'}),'P0902');
 await twice('dp_resolve',{id:absence,resolution:'completed'});
 await twice('hr_movement',{id:relationship,kind:'position',position_id:position2,effective_on:date.past,reason:'Movimentação fictícia'});
 await reject(run('hr_movement',{id:relationship,kind:'position',position_id:position2,effective_on:date.today,reason:'Sem alteração'}),'P0902');
 await twice('hr_movement',{id:relationship,kind:'end',position_id:null,effective_on:date.today,reason:'Fim fictício'});
 await reject(run('dp_profile',{...prof,effective_on:date.today}),'P0902');
 await twice('dp_close',{id:assignment,closed_on:date.today,reason:'Devolução fictícia'});
 await reject(run('payroll_period',{company_id:ids.seller,competence:date.competence}),'42501');
 await as(ids.owner);await twice('hr_revoke',{id:editorGrant,reason:'Revogação fictícia'});
 await as(ids.editor);await reject(run('dp_profile',prof,replayId),'42501');equal(await count('business.hr_relationships'),0);equal(await count('business.personnel_command_receipts'),0);
 await as(ids.owner);equal(await count('business.hr_relationships'),1);equal(await count('business.hr_movements'),2);
 await reject(run('payroll_period',{company_id:ids.seller,competence:date.competence}),'42501');
 const payGrant=(await twice('payroll_grant',grant)).id;
 const period=(await twice('payroll_period',{company_id:ids.seller,competence:date.competence})).id;
 const lines=[{kind:'tax',payee_id:ids.customer,amount:'100.01',issued_on:date.today,due_on:date.future},{kind:'benefit',payee_id:ids.wrongCustomer,amount:'50.24',issued_on:date.today,due_on:date.future}];
 const payload={id:period,source_reference:'ORIGEM FICTÍCIA',lines};
 await reject(run('payroll_import',{...payload,lines:[{...lines[0],cpf:'não informado'}]}),'P0902');
 await reject(run('payroll_import',{...payload,lines:[{...lines[0],payee_id:ids.worker}]}),'P0902');
 const batch=(await twice('payroll_import',payload)).batch_id;
 equal((await q("SELECT total::text,status,source_hash=encode(sha256(convert_to(lines::text,'UTF8')),'hex') AS hash_ok FROM business.payroll_batches WHERE id=$1",[batch])).rows[0],{total:'150.25',status:'imported',hash_ok:true});
 await reject(run('payroll_import',payload),'P0902');
 await reject(run('payroll_integrate',{id:batch}),'P0902');equal(await count('business.financial_obligations'),0);
 await twice('payroll_decision',{id:batch,status:'approved',reason:'Conferência fictícia'});
 await reject(q("UPDATE business.payroll_batches SET status='integrated',integrated_by=$1,integrated_at=now(),integration_op=$2 WHERE id=$3",[ids.owner,randomUUID(),batch]),'P0902');
 equal((await q('SELECT status FROM business.payroll_batches WHERE id=$1',[batch])).rows[0].status,'approved');
 await twice('payroll_integrate',{id:batch});equal(await count('business.payroll_finance_links'),2);equal(await count('business.financial_obligations'),2);
 equal((await q('SELECT sum(amount)::text total FROM business.financial_obligations')).rows[0].total,'150.25');
 const portal=(await q("INSERT INTO business.portal_grants(tenant_id,company_id,party_id,user_id,portal_role,valid_from,valid_until,reason,operation_id,created_by) VALUES($1,$2,$3,$4,'accountant',$5,$6,'Concessão fictícia',$7,$8) RETURNING id",[ids.tenant,ids.seller,ids.wrongCustomer,ids.accountant,date.past,date.future,randomUUID(),ids.owner])).rows[0].id;
 const handoff=(await twice('payroll_handoff',{id:batch,grant_id:portal})).link_id;check(handoff);
 equal(await count('business.accounting_pendencies'),1);equal(await count('business.payroll_accounting_links'),1);
 const pend=(await q('SELECT title,description FROM business.accounting_pendencies')).rows[0];check(!pend.description.includes('150.25')&&!pend.description.includes(ids.worker));
 await reject(run('payroll_handoff',{id:batch,grant_id:portal}),'P0902');
 await reject(q('DELETE FROM business.payroll_batches WHERE id=$1',[batch]),'42501');
 await twice('payroll_revoke',{id:payGrant,reason:'Revogação fictícia'});
 equal(await count('business.payroll_batches'),0);await reject(run('payroll_integrate',{id:batch}),'42501');
 await as(ids.viewer);equal(await count('business.hr_relationships'),0);equal(await count('business.personnel_command_receipts'),0);await reject(run('hr_grant',grant),'42501');
 await as(ids.other,ids.otherTenant);await reject(run('hr_position',position),'42501');
 console.log('RH, DP e folha agregada: '+checks+' verificações SQL isoladas aprovadas.');
} finally {await db.close();}
