import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';

test('Cloudflare RPC invokes the private Guide method but the public HTTP path cannot',{timeout:30000},async()=>{
 const result=await build({entryPoints:[new URL('../src/worker.js',import.meta.url).pathname],bundle:true,platform:'browser',format:'esm',write:false,external:['cloudflare:workers']});
 const caller="export default {async fetch(request,env){const result=await env.BUSINESS.recordGuia({});return Response.json(result);}}";
 const mf=new Miniflare({workers:[
  {config:{name:'caller',compatibilityDate:'2026-11-25',manifest:{mainModule:'worker.js',modules:{'worker.js':{type:'esm',contents:caller}}},env:{BUSINESS:{type:'worker',worker:'business',exportName:'GuiaProjectionEntrypoint'}}}},
  {config:{name:'business',compatibilityDate:'2026-11-25',manifest:{mainModule:'worker.js',modules:{'worker.js':{type:'esm',contents:result.outputFiles[0].text}}}}}
 ]});
 try{
  const r=await mf.dispatchFetch('http://localhost/rpc');assert.deepEqual(await r.json(),{status:400,data:{error:'Solicitação de origem inválida.'}});
  const business=await mf.getWorker('business');const publicResp=await business.fetch('http://business/recordGuia',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  assert.notEqual(publicResp.status,400);assert.equal(publicResp.status,503);
  const health=await business.fetch('http://business/health');assert.equal(health.status,200);
 }finally{await mf.dispose();}
});
