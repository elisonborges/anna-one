import test from 'node:test';
import assert from 'node:assert/strict';
import {authorize,context} from '../src/auth.js';
const org='12345678-1234-1234-1234-123456789012',other='34567890-1234-1234-1234-123456789012',user='23456789-1234-1234-1234-123456789012';
const req=(o=org,t='token')=>new Request('https://example.test/api/v1/session',{headers:{'X-Organization-Id':o,Authorization:'Bearer '+t}});
const env=({master=false,grant=org,status=200,scope='organization',account=true,write=false}={})=>({AUTHORITY:{fetch:async r=>{
 let p=new URL(r.url).pathname;
 assert.equal(r.headers.get('Authorization'),'Bearer token');
 if(p==='/v1/flow/context')return Response.json({authenticated:account,user_id:user,master,scope:'flow-context-v1'});
 if(p==='/v1/admin/institutions')return Response.json({items:[{id:org,name:'A',status:'active'},{id:other,name:'B',status:'inactive'}]});
 if(p==='/v1/institution/me')return Response.json({institutions:[{id:org,name:'A',role:'institution_admin'},{id:other,name:'B',role:'member'}],modules:[{code:'inventario'}]});
 if(p==='/v1/inventory/authorize'){const b=await r.json();return Response.json({authorized:true,organizationId:grant,userId:user,permission:b.permission,scope},{status:status!==200?status:b.permission==='inventory.write'&&!write?403:200});}
 throw Error('unexpected route');
}}});
test('missing authority fails closed',async()=>assert.equal((await authorize(req(),{},'inventory.read')).status,503));
test('invalid organization rejected',async()=>assert.equal((await authorize(req('other'),{},'inventory.read')).status,400));
test('cross-tenant decision denied',async()=>assert.equal((await authorize(req(),env({grant:other}),'inventory.read')).status,403));
test('scoped decision accepted',async()=>assert.equal((await authorize(req(),env(),'inventory.read')).status,200));
test('nonorganization scope rejected',async()=>assert.equal((await authorize(req(),env({scope:'unit'}),'inventory.read')).status,403));
test('missing credentials rejected',async()=>assert.equal((await authorize(new Request('https://example.test'),{},'inventory.read')).status,401));
test('master only active confirmed organization can write',async()=>assert.equal((await authorize(req(),env({master:true}),'inventory.write')).status,200));
test('master denied nonexistent or inactive organization',async()=>assert.equal((await authorize(req(other),env({master:true}),'inventory.read')).status,403));
test('nonmaster does not infer grant from aggregated module codes',async()=>{const r=await context(req(),env({status:404}));assert.deepEqual(r.context.organizations,[]);assert.equal(r.context.authorityPending,true);});
test('nonmaster allowed only exact scope, read no write',async()=>{const r=await context(req(),env());assert.deepEqual(r.context.organizations,[{id:org,name:'A',role:'institution_admin',canWrite:false}]);});
test('invalid account cannot use Master flag',async()=>assert.equal((await authorize(req(),env({master:true,account:false}),'inventory.read')).status,403));
test('master context omits inactive institution',async()=>assert.deepEqual((await context(req(),env({master:true}))).context.organizations.map(x=>x.id),[org]));
