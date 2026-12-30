import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {randomUUID} from 'node:crypto';import {makeRegistry} from './registry.mjs';
const org='11111111-1111-4111-8111-111111111111',store='22222222-2222-4222-8222-222222222222',subject='33333333-3333-4333-8333-333333333333',instance='44444444-4444-4444-8444-444444444444',other='55555555-5555-4555-8555-555555555555',scope={organization:org,store,subject};
test('registry: confined privileges, scope, revision, revocation, strictly newer grant and append-only audit',async()=>{
 const db=new PGlite();try{
  const migration=await readFile(new URL('./db/001-installation-registry.sql',import.meta.url),'utf8');await db.exec(migration);await db.exec(migration);await db.query('INSERT INTO anna_commerce_provisioning.pilot_scopes(organization,store) VALUES($1,$2)',[org,store]);
  await db.exec('SET ROLE anna_commerce_issuer');const registry=makeRegistry((q,p)=>db.query(q,p));
  await assert.rejects(db.query('SELECT * FROM anna_commerce_provisioning.installations'));await assert.rejects(db.query('SELECT * FROM anna_commerce_provisioning.pilot_scopes'));
  await assert.rejects(db.query('UPDATE anna_commerce_provisioning.installations SET status=\'revoked\''));
  assert.equal(await registry.get(scope,instance),null);
  const i=await registry.register(scope,instance);assert.equal(i.status,'active');assert.equal(i.revision,1);assert.equal(i.responsible,subject);
  assert.equal((await registry.register(scope,instance)).revision,1);
  assert.equal(await registry.get({...scope,store:other},instance),null);
  await assert.rejects(registry.register({...scope,store:other},instance),/pilot_scope_denied/);
  await assert.rejects(registry.register({...scope,subject:other},instance),/installation_scope_conflict/);
  const now=Math.floor(Date.now()/1000),payload={instance,jti:randomUUID(),iat:now-2,exp:now+86398};
  assert.equal((await registry.grant(scope,payload,1,'fixture','a'.repeat(64))).jti,payload.jti);
  await assert.rejects(registry.grant(scope,{...payload,jti:randomUUID()},1,'fixture','a'.repeat(64)),/grant_not_newer/);
  const revoked=await registry.status(scope,instance,1,'revoked','Teste de revogação');assert.equal(revoked.revision,2);
  await assert.rejects(registry.grant(scope,{...payload,jti:randomUUID(),iat:now-1},1,'fixture','b'.repeat(64)),/installation_not_active/);
  await assert.rejects(registry.status(scope,instance,1,'active','Reativar'),/revision_conflict/);
  const enabled=await registry.status(scope,instance,2,'active','Reativação autorizada');assert.equal(enabled.revision,3);
  await assert.rejects(registry.grant(scope,{...payload,jti:randomUUID(),iat:now-1,exp:now+31*86400},3,'fixture','b'.repeat(64)),/invalid_grant_time/);
  assert.equal((await registry.grant(scope,{...payload,jti:randomUUID(),iat:now-1},3,'fixture','b'.repeat(64))).revision,3);
  await db.exec('RESET ROLE');assert.equal((await db.query('SELECT count(*)::int n FROM anna_commerce_provisioning.grants')).rows[0].n,2);
  assert.deepEqual((await db.query('SELECT action FROM anna_commerce_provisioning.events ORDER BY at')).rows.map(x=>x.action),['register','issue','revoke','enable','issue']);
 }finally{await db.close()}
});
