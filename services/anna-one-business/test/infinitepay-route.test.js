import test from 'node:test';import assert from 'node:assert/strict';import {checkoutRoute,validReconciliation} from '../src/infinitepay.js';
const order='11111111-1111-4111-8111-111111111111',checkout='22222222-2222-4222-8222-222222222222',seller='33333333-3333-4333-8333-333333333333',confirmation='44444444-4444-4444-8444-444444444444',op='55555555-5555-4555-8555-555555555555';
const base={INFINITEPAY_API_KEY:'fixture',INFINITEPAY_SELLER_ID:seller,INFINITEPAY_HANDLE:'loja-ficticia'};
const fail=(status,error)=>{throw Object.assign(Error(error),{status});};
const invoke=({path,env=base,method='POST',payload={confirmed:true,request_id:op},execute,fetcher})=>checkoutRoute({path:path.split('?')[0],request:new Request('https://business.example'+path,{method}),env,sql:null,tenant:'fixture',user:'fixture',execute:async(s,t,u,query,args,serial)=>query==='SELECT 1'?{role:'owner',rows:[{}]}:execute(query,args,serial),body:async()=>payload,fail,send:(body,status=200)=>({body,status}),fetcher});
const never=()=>{throw Error('Não pode chamar provedor real');};
test('Geração real desabilitada por padrão mesmo com configuração; nenhum registro externo',async()=>{
 await assert.rejects(invoke({path:'/v1/infinitepay-checkouts/'+order,execute:never,fetcher:never}),e=>e.status===503);
 const res=await invoke({path:'/v1/infinitepay-checkouts?seller='+seller,method:'GET',execute:(query,args)=>{assert.match(query,/infinitepay_receivable/);assert.equal(args[1],seller);return {role:'owner',rows:[]};},fetcher:never});
 assert.deepEqual(res.body,{configured:true,create_enabled:false,items:[]});
});
test('Timeout externo reserva uma única tentativa e não repete',async()=>{
 let calls=0,reservations=0;
 const exec=(query,args,serial)=>{assert.match(query,/reserve_infinitepay_checkout/);assert.equal(serial,true);return {role:'owner',rows:[{checkout_id:checkout,amount_cents:10001,expires_at:new Date(Date.now()+3600000).toISOString(),claimed:++reservations===1,checkout_url:null}]};};
 const fetcher=async(url,opts)=>{calls++;assert.equal(JSON.parse(opts.body).handle,base.INFINITEPAY_HANDLE);assert.equal(JSON.parse(opts.body).items[0].price,10001);throw Error('timeout fictício');};
 const args={path:'/v1/infinitepay-checkouts/'+order,env:{...base,INFINITEPAY_LIVE_CREATE:'true'},execute:exec,fetcher};
 await assert.rejects(invoke(args),e=>e.status===503);await assert.rejects(invoke(args),e=>e.status===409);assert.equal(calls,1);
});
test('Confirmação anterior recuperada sem nova consulta; confirmação conflitante bloqueada',async()=>{
 const path='/v1/infinitepay-checkouts/'+checkout+'/confirm',payload={confirmed:true,request_id:op,transaction_nsu:'tx1',slug:'slug1'};
 const exec=q=>{assert.match(q,/transaction_nsu,v.slug/);return {role:'owner',rows:[{confirmation_id:confirmation,transaction_nsu:'tx1',slug:'slug1'}]};};
 assert.deepEqual(await invoke({path,payload,execute:exec,fetcher:never}),{body:{item:{confirmation_id:confirmation},reused:true},status:200});
 await assert.rejects(invoke({path,payload:{...payload,slug:'other'},execute:exec,fetcher:never}),e=>e.status===409);
});
test('Pagamento confirmado pelo provedor não liquida automaticamente; divergência não grava',async()=>{
 const path='/v1/infinitepay-checkouts/'+checkout+'/confirm',payload={confirmed:true,request_id:op,transaction_nsu:'tx1',slug:'slug1'};
 let writes=0;const exec=(q,args,serial)=>{if(q.includes('transaction_nsu,v.slug'))return {role:'owner',rows:[]};if(q.includes('SELECT id,amount_cents'))return {role:'owner',rows:[{id:checkout,amount_cents:'10001'}]};assert.match(q,/record_infinitepay_confirmation/);assert.equal(serial,true);assert.deepEqual(args.slice(3,5),[10001,10201]);writes++;return {role:'owner',rows:[{confirmation_id:confirmation}]};};
 const mock=d=>async()=>new Response(JSON.stringify(d));const paid={success:true,paid:true,amount:10001,paid_amount:10201,installments:1,capture_method:'pix'};
 await assert.rejects(invoke({path,payload,execute:exec,fetcher:mock({...paid,paid:false})}),e=>e.status===409);
 await assert.rejects(invoke({path,payload,execute:exec,fetcher:mock({...paid,amount:10000})}),e=>e.status===503);
 assert.equal(writes,0);assert.equal((await invoke({path,payload,execute:exec,fetcher:mock(paid)})).status,201);assert.equal(writes,1);
});
test('Extrato com valor líquido zero ou divergente é rejeitado',()=>{
 const p={confirmed:true,request_id:op,installment_id:checkout,gross_cents:10001,fee_cents:301,net_cents:9700,settled_on:'2026-01-01',reference:'Extrato fictício'};
 assert.equal(validReconciliation(p),true);assert.equal(validReconciliation({...p,fee_cents:10001,net_cents:0}),false);assert.equal(validReconciliation({...p,net_cents:9701}),false);
});
