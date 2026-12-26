import test from 'node:test';import assert from 'node:assert/strict';import {routes,classify,probe,checkAll} from './native-access-smoke.mjs';
test('somente 401/403 comprovam bloqueio; 200, redirecionamento, 404 e indisponibilidade não passam',()=>{
 for(const status of [401,403])assert.equal(classify(status),'bloqueado');
 for(const status of [200,204,301,302,404])assert.equal(classify(status),'não confirmado');
 for(const status of [429,500,503,null])assert.equal(classify(status),'inconclusivo');
});
test('lista fixa sem duplicação, somente HTTPS e sem destinos de escrita',()=>{
 assert.equal(routes.length,15);assert.equal(new Set(routes.map(x=>x[1])).size,15);
 for(const [,url] of routes){const u=new URL(url);assert.equal(u.protocol,'https:');assert.ok(!u.username&&!u.password&&!u.hash);}
});
test('cada verificação usa GET sem cookies nem redirecionamento; não lê payload',async()=>{
 const calls=[];const fake=async(url,options)=>{calls.push({url,options});return {status:401,body:{cancel:async()=>{}},json(){throw Error('não ler corpo');}}};
 const result=await checkAll(fake);assert.equal(result.checked,30);assert.equal(result.blocked,30);
 for(const c of calls){assert.equal(c.options.method,'GET');assert.equal(c.options.credentials,'omit');assert.equal(c.options.redirect,'manual');assert.equal(c.options.cache,'no-store');assert.equal(c.options.headers.Origin,'https://annaone.com.br');}
 assert.equal(calls.filter(c=>c.options.headers.Authorization).length,15);
 assert.equal(new Set(calls.filter(c=>c.options.headers.Authorization).map(c=>c.options.headers.Authorization)).size,1);
});
test('rede indisponível e acesso inesperado são evidências distintas',async()=>{
 const a=await probe(routes[0],'sem-credencial',async()=>{throw Error('offline')});assert.equal(a.result,'inconclusivo');assert.equal(a.status,null);
 const b=await probe(routes[0],'credencial-invalida',async()=>({status:200}));assert.equal(b.result,'não confirmado');
});
