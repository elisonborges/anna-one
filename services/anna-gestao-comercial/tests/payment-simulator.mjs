import test from 'node:test';import assert from 'node:assert/strict';import {createPaymentSandbox} from '../web/payment-simulator.mjs';
const request=(scenario='timeout-approved',method='pix')=>({id:crypto.randomUUID(),amount:2500,method,scenario});
test('timeout never duplicates the attempt or automatically books a sale',()=>{
 const lab=createPaymentSandbox(),r=request();assert.equal(lab.submit(r).status,'uncertain');assert.equal(lab.submit(r).attempts,1);assert.throws(()=>lab.cancel(r.id),/Confirme/);assert.throws(()=>lab.submit({...r,amount:2600}),/dados diferentes/);const known=lab.query(r.id);assert.equal(known.status,'approved');assert.equal(known.attempts,1);assert.equal(known.canBookSale,false);assert(known.simulated);assert.throws(()=>lab.cancel(r.id),/pendente/);
});
test('pending, declined and cancelled transitions respect provider state',()=>{
 const lab=createPaymentSandbox(),r=request('timeout-pending','debito');assert.equal(lab.submit(r).status,'uncertain');assert.equal(lab.query(r.id).status,'pending');lab.resolvePending(r.id,'declined');assert.throws(()=>lab.cancel(r.id),/pendente/);assert.equal(lab.query(r.id).status,'declined');
 const p=request('pending','credito');lab.submit(p);assert.equal(lab.cancel(p.id).status,'cancelled');assert.equal(lab.submit(p).status,'cancelled');assert.throws(()=>lab.resolvePending(p.id,'approved'),/pendente/);
});
test('invalid amounts and unsupported methods fail closed',()=>{const lab=createPaymentSandbox();assert.throws(()=>lab.submit({...request(),amount:-1}),/inválida/);assert.throws(()=>lab.submit({...request(),method:'unknown'}),/inválida/);assert.throws(()=>lab.query(crypto.randomUUID()),/não encontrada/)});
