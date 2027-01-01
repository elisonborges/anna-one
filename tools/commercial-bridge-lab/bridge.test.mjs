import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {BridgeLab,seal,fingerprint,acknowledge} from './bridge.mjs';
import {commercialDraft} from '../../services/anna-barber/src/readiness.mjs';
import {makeFoodDraft} from '../../shared/commercial-core/food-order.mjs';
import {commerceHandoff} from '../../services/anna-auto/src/materials.mjs';
const keys=()=>generateKeyPairSync('ed25519');
function mockQuery(row){const sql=(...args)=>args;sql.transaction=async()=>[[],[row]];return sql}
async function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'anna-bridge-lab-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const org=randomUUID(),master=keys(),targetKeys=keys(),sourceKeys=[keys(),keys(),keys()],target={organizationId:org,unitId:randomUUID(),installationId:randomUUID(),active:true,key:targetKeys.publicKey};
 const sources=['anna-barber','anna-food','anna-auto'].map((source,i)=>({source,organizationId:org,unitId:randomUUID(),active:true,key:sourceKeys[i].publicKey}));
 let now=Date.now();const config={organizationId:org,masterKey:master.publicKey,sources,targets:[target],clock:()=>now};
 const path=join(dir,'bridge.sqlite'),ackPath=join(dir,'ack.sqlite');
 const contracts=sources.map(s=>({schema:'anna.commercial.lab-binding.v1',mode:'synthetic-review',id:randomUUID(),organizationId:org,source:s.source,sourceUnitId:s.unitId,targetUnitId:target.unitId,installationId:target.installationId,sourceKeyHash:fingerprint(s.key),targetKeyHash:fingerprint(target.key),revision:1,issuedAt:now,expiresAt:now+1800000}));
 const proof=(c,i)=>({master:seal(c,master.privateKey),source:seal(c,sourceKeys[i].privateKey),target:seal(c,targetKeys.privateKey)});
 const entry=randomUUID(),intake=randomUUID();
 const beauty=await commercialDraft(mockQuery({id:entry,code:'LAB-1',day:'2027-01-01',professionalId:randomUUID(),revision:1,items:[{id:randomUUID(),line:1,title:'Corte fictício',price:3500,duration:30}],total:3500,duration:30,closedAt:'2027-01-01T04:00:00Z'}),{organizationId:org},new URL('https://example.invalid/?unitId='+sources[0].unitId+'&id='+entry));
 const food=makeFoodDraft({items:[{title:'Prato fictício',variant:'Grande',extras:[],quantity:2,unitPriceCents:1800}],deliveryFeeCents:400,totalCents:4000},{organizationId:org,unitId:sources[1].unitId,requestId:randomUUID()});
 const auto=(await commerceHandoff(mockQuery({snapshot:{quote:{number:1,status:'approved',items:[{code:'service',qty:1,unitCents:8000}]},order:{code:'LAB-OS',quoteNumber:1,status:'ready',done:[true]}}}),{organizationId:org},sources[2].unitId,intake)).scopedOrderDraft;
 const drafts=[beauty,food,auto];
 const transfer=(c,d)=>({schema:'anna.commercial.lab-transfer.v1',bindingId:c.id,revision:c.revision,draft:d});
 const receive=(db,i,c=contracts[i],d=drafts[i],signer=sourceKeys[i].privateKey,targetSigner=targetKeys.privateKey)=>{const packet=transfer(c,d);return db.receive(packet,seal(packet,signer),targetSigner)};
 return {dir,path,ackPath,config,org,master,targetKeys,sourceKeys,target,sources,contracts,drafts,proof,transfer,receive,setNow:v=>{now=v}};
}
test('Beauty, Food e Auto: rascunhos produzidos pelas funções reais, aceite bilateral, recibo assinado e persistência',async t=>{
 const f=await setup(t);let db=new BridgeLab(f.path,f.config);
 try{
  for(const [i,c] of f.contracts.entries()){db.approve(c,f.proof(c,i));const result=f.receive(db,i);assert.equal(result.receipt.totalCents,[3500,4000,8000][i]);assert.equal(result.receipt.canPost,false);const options={packet:f.transfer(c,f.drafts[i]),contract:c,targetKey:f.targetKeys.publicKey,result};assert.equal(acknowledge(f.ackPath,options).duplicate,false);assert.equal(acknowledge(f.ackPath,options).duplicate,true);}
  assert.equal(db.db.prepare('SELECT count(*) n FROM inbox').get().n,3);
  db.close();db=new BridgeLab(f.path,f.config);
  for(let i=0;i<3;i++)assert.equal(f.receive(db,i).receipt.canPost,false);
  assert.equal(db.db.prepare('SELECT count(*) n FROM inbox').get().n,3);
  assert.deepEqual(db.db.prepare('SELECT name FROM sqlite_master WHERE type=\'table\' ORDER BY name').all().map(x=>x.name),['audit','bindings','inbox']);
 }finally{db.close()}
});
test('nega origem, destino, aceite bilateral ou Master falsos antes de criar vínculo',async t=>{
 const f=await setup(t),db=new BridgeLab(f.path,f.config);t.after(()=>db.close());const c=f.contracts[0],p=f.proof(c,0);
 for(const k of ['master','source','target'])assert.throws(()=>db.approve(c,{...p,[k]:p[k==='master'?'source':'master']}),/autorização/);
 for(const patch of [{organizationId:randomUUID()},{sourceUnitId:randomUUID()},{targetUnitId:randomUUID()},{installationId:randomUUID()},{sourceKeyHash:'0'.repeat(64)},{expiresAt:c.expiresAt+1}]){const bad={...c,...patch};assert.throws(()=>db.approve(bad,f.proof(bad,0)))}
 assert.equal(db.db.prepare('SELECT count(*) n FROM bindings').get().n,0);
});
test('nega rascunho alterado, outro estabelecimento, outro módulo, recibo assinado pela instalação errada',async t=>{
 const f=await setup(t),db=new BridgeLab(f.path,f.config);t.after(()=>db.close());const c=f.contracts[1],d=f.drafts[1];db.approve(c,f.proof(c,1));
 const packet=f.transfer(c,d),signature=seal(packet,f.sourceKeys[1].privateKey);
 assert.throws(()=>db.receive({...packet,draft:{...d,totalCents:1}},signature,f.targetKeys.privateKey),/Assinatura/);
 for(const patch of [{unitId:randomUUID()},{organizationId:randomUUID()},{totalCents:1},{paymentStatus:'paid'},{fiscalStatus:'issued'},{idempotencyKey:'anna-food:fake'},{source:'anna-auto'}])assert.throws(()=>f.receive(db,1,c,{...d,...patch}));
 assert.throws(()=>f.receive(db,1,c,d,f.sourceKeys[0].privateKey),/Assinatura/);
 assert.throws(()=>f.receive(db,1,c,d,f.sourceKeys[1].privateKey,keys().privateKey),/Chave do PDV/);
 assert.equal(db.db.prepare('SELECT count(*) n FROM inbox').get().n,0);
});
test('replay idempotente; alteração ou nova revisão do mesmo atendimento não duplica conferência',async t=>{
 const f=await setup(t),db=new BridgeLab(f.path,f.config);t.after(()=>db.close());const c=f.contracts[0],d=f.drafts[0];db.approve(c,f.proof(c,0));
 const r=f.receive(db,0);assert.deepEqual(f.receive(db,0),r);
 assert.throws(()=>f.receive(db,0,c,{...d,code:'LAB-2'}),/Conferência anterior/);
 assert.throws(()=>f.receive(db,0,c,{...d,idempotencyKey:d.idempotencyKey.replace(/:1$/,':2')}),/Conferência anterior/);
 assert.equal(db.db.prepare('SELECT count(*) n FROM inbox').get().n,1);
});
test('revogação, revisão e expiração são verificadas no momento da entrada',async t=>{
 const f=await setup(t),db=new BridgeLab(f.path,f.config);t.after(()=>db.close());const c=f.contracts[0];db.approve(c,f.proof(c,0));
 const rev={schema:'anna.commercial.lab-revoke.v1',organizationId:f.org,bindingId:c.id,revision:1};assert.throws(()=>db.revoke(rev,seal(rev,f.sourceKeys[0].privateKey)));db.revoke(rev,seal(rev,f.master.privateKey));
 assert.throws(()=>f.receive(db,0),/revogado/);
 const replacement={...c,id:randomUUID(),revision:2};db.approve(replacement,f.proof(replacement,0));
 assert.throws(()=>db.approve(c,f.proof(c,0)),/Revisão/);
 assert.throws(()=>f.receive(db,0),/revogado/);
 assert.equal(f.receive(db,0,replacement).receipt.canPost,false);
 f.setNow(c.expiresAt);assert.throws(()=>f.receive(db,0,replacement),/expirado/);
});
test('troca da chave do catálogo invalida vínculo anterior e não aceita confirmação forjada',async t=>{
 const f=await setup(t),db=new BridgeLab(f.path,f.config);t.after(()=>db.close());const c=f.contracts[2],d=f.drafts[2];db.approve(c,f.proof(c,2));const result=f.receive(db,2);
 assert.throws(()=>acknowledge(f.ackPath,{packet:f.transfer(c,d),contract:c,targetKey:keys().publicKey,result}),/Chave de destino/);
 assert.throws(()=>acknowledge(f.ackPath,{packet:f.transfer(c,d),contract:c,targetKey:f.targetKeys.publicKey,result:{...result,receipt:{...result.receipt,canPost:true}}}),/Confirmação/);
 f.sources[2].key=keys().publicKey;assert.throws(()=>f.receive(db,2),/catálogo autorizado/);
});
