import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCommercialRetry,commercialDateBr,commercialToday} from '../../../app/business/commercial-retry.js';
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002';
test('retry de um formulário usa o mesmo identificador até confirmação; conteúdo novo é independente',async()=>{
 const cache=createCommercialRetry();const first=await cache.prepare('/v1/proposals','POST',{title:'Fictício',lines:[{quantity:'2'}],request_id:a});
 const second=await cache.prepare('/v1/proposals','POST',{lines:[{quantity:'2'}],title:'Fictício',request_id:b});
 assert.equal(second.id,a);assert.equal(second.payload.request_id,a);
 const changed=await cache.prepare('/v1/proposals','POST',{title:'Outro',lines:[{quantity:'2'}],request_id:b});assert.equal(changed.id,b);
 cache.confirm(second);const deliberate=await cache.prepare('/v1/proposals','POST',{title:'Fictício',lines:[{quantity:'2'}],request_id:b});assert.equal(deliberate.id,b);
 cache.clear();assert.equal((await cache.prepare('/v1/proposals','POST',{title:'Fictício',lines:[{quantity:'2'}],request_id:a})).id,a);
});
test('somente rotas comerciais específicas têm retry, limite e datas no fuso brasileiro',async()=>{
 const cache=createCommercialRetry({limit:1});
 assert.equal(await cache.prepare('/v1/infinitepay-checkouts','POST',{request_id:a}),null);
 assert.equal(await cache.prepare('/v1/proposals','GET',{}),null);
 await cache.prepare('/v1/catalog/categories','POST',{name:'Teste',request_id:a});
 await assert.rejects(cache.prepare('/v1/catalog/categories','POST',{name:'Outro',request_id:b}),/pendentes/);
 assert.equal(commercialDateBr('2026-12-24'),'24/12/2026');assert.equal(commercialToday(new Date('2026-12-25T01:00:00Z')),'2026-12-24');
});
test('UI usa retry apenas após sessão e confirma recibo; não persistir dados em storage',()=>{
 const js=readFileSync(new URL('../../../app/business/business.js',import.meta.url),'utf8');
 assert.ok(js.includes('await commercialRetry.prepare(path,method,payload)'));assert.ok(js.includes('commercialRetry.confirm(retryHandle)'));assert.ok(js.includes('commercialRetry.clear()'));
 const module=readFileSync(new URL('../../../app/business/commercial-retry.js',import.meta.url),'utf8');assert.ok(!module.includes('localStorage')&&!module.includes('sessionStorage'));
});

test('mudança de sessão durante hash cancela operação anterior',async()=>{let resolve;const cache=createCommercialRetry({digest:()=>new Promise(r=>resolve=r)});const pending=cache.prepare('/v1/proposals','POST',{title:'Fictício',request_id:a});cache.clear();resolve('hash');await assert.rejects(pending,/Sessão substituída/);});
