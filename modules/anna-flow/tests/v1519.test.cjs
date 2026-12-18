const test=require('node:test'),assert=require('node:assert/strict');
const journey=require('../journey-events'),auth=require('../auth-api'),central=require('../central-auth'),api=require('../centers-api');
function response(){return {send:(_res,status,body)=>({status,body})}}
test('journey identifiers stable, independent, event scope explicit',async()=>{
 const a={serviceId:3},b={serviceId:3},calls=[];const j=journey.ensure(a);
 assert.equal(journey.ensure(a),j);assert.notEqual(journey.ensure(b),j);
 await journey.record({query:async(...x)=>calls.push(x)},{client_id:7,id:8},'transfer',a,{toServiceId:4},{id:5});
 assert.deepEqual(calls[0][1],[j,7,8,'transfer',3,null,4,5])
});
test('unauthenticated and attendants are denied',async()=>{
 const orig=auth.session,other=central.session;try{
 central.session=async()=>null;const pool={query:async()=>{throw Error('unexpected DB access')}};
 auth.session=async()=>null;assert.equal((await api.handle({method:'GET',url:'/api/centers',headers:{}},{},{pool,...response()})).status,403);
 auth.session=async()=>({id:3,client_id:1,role:'atendente'});assert.equal((await api.handle({method:'GET',url:'/api/centers',headers:{}},{},{pool,...response()})).status,403)
 }finally{auth.session=orig;central.session=other}
});
test('administrator cannot choose arbitrary tenant',async()=>{
 const orig=auth.session;try{auth.session=async()=>({id:3,client_id:1,role:'admin'});const pool={query:async()=>{throw Error('unexpected DB access')}};
 assert.equal((await api.handle({method:'GET',url:'/api/centers?client=2',headers:{}},{},{pool,...response()})).status,403)
 }finally{auth.session=orig}
});
test('institutional user cannot register another tenant as participant',async()=>{
 const orig=auth.session;try{
 auth.session=async()=>({id:3,client_id:1,role:'admin'});
 let rolled=false;const cx={query:async(s)=>{if(s==='ROLLBACK'){rolled=true;return {}};if(s==='BEGIN')return {};if(s.includes('SELECT * FROM flow_centers'))return {rowCount:1,rows:[{id:2,active:true}]};throw Error('unexpected write')},release(){}};
 const pool={query:async()=>({rowCount:1,rows:[{id:1,name:'A'}]}),connect:async()=>cx};
 const req={method:'POST',url:'/api/centers?client=1',headers:{},async *[Symbol.asyncIterator](){yield JSON.stringify({type:'organ_create',centerId:2,participantId:9,name:'B'})}};
 assert.equal((await api.handle(req,{},{pool,...response()})).status,403);assert.equal(rolled,true)
 }finally{auth.session=orig}
});
