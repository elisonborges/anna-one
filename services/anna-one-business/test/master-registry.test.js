import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import {masterRegistryRoute} from '../src/master-registry.js';
const ID='00000000-0000-4000-8000-000000000011',OTHER='00000000-0000-4000-8000-000000000012';
const ok={projection:{scope_complete:true,institutions:[{id:ID,name:'Matriz fictícia',organization_kind:'matrix',client_code:'CLI-TST'}],groups:[]}};
const request=new Request('https://business.example/v1/master-registry');
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const send=(data,status=200)=>Response.json(data,{status});
function context({role='owner',row=ok,scope=[ID],method='GET'}={}){
 const calls=[];
 return {calls,request:new Request(request.url,{method}),env:{},sql:{},tenant:'fixture',user:'fixture',fail,send,
 masterInstitutions:async()=>{calls.push('central');return new Set(scope)},
 execute:async(_s,_t,_u,q,params)=>{calls.push(q);return q==='SELECT 1'?{role,rows:[{}]}:{role,rows:[row]}}};
}
test('projeção só após vínculo Business e escopo central; classificação é fornecida pela origem',async()=>{const x=context();const p=await (await masterRegistryRoute(x)).json();assert.equal(p.items[0].organization_kind,'matrix');assert.equal(p.items[0].client_code,'CLI-TST');assert.equal(p.writes_permissions,false);assert.deepEqual(x.calls,['SELECT 1','central','SELECT business.master_registry_projection($1::uuid[]) AS projection']);});
test('sem associação não consulta Master nem projeção',async()=>{const x=context({role:'none'});await assert.rejects(masterRegistryRoute(x),{status:403});assert.deepEqual(x.calls,['SELECT 1']);});
test('resultado parcial, duplicado ou fora do escopo não expõe dados',async()=>{for(const row of [{projection:{...ok.projection,scope_complete:false}},{projection:{...ok.projection,institutions:[{id:OTHER}]}},{projection:{...ok.projection,institutions:[]}}])await assert.rejects(masterRegistryRoute(context({row})),{status:503});});
test('projeção de leitura admite consulta sem escrita; POST recusado antes do banco',async()=>{const x=context({role:'registry_viewer'});assert.equal((await (await masterRegistryRoute(x)).json()).role,'registry_viewer');const y=context({method:'POST'});assert.equal((await masterRegistryRoute(y)).status,405);assert.equal(y.calls.length,0);});
test('Worker sem sessão nega projeção protegida',async()=>{const r=await worker.fetch(request,{DATABASE_URL:'postgresql://fixture:fixture@example.invalid/fixture',INTERNAL_TENANT_ID:ID});assert.equal(r.status,401);});
