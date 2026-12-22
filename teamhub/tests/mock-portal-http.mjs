// Test-only preload. Never contacts Neon or Cloudflare; all identities fictional.
import {decodeJwt} from 'jose';
const original=globalThis.fetch;
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',c='00000000-0000-4000-8000-000000000003';
const oa='10000000-0000-4000-8000-000000000001',ob='10000000-0000-4000-8000-000000000002',oc='10000000-0000-4000-8000-000000000003';
const member='20000000-0000-4000-8000-000000000001',master='20000000-0000-4000-8000-000000000002';
const orgs=[{id:oa,name:'Alpha',display_name:'Alpha',logo_url:'',master_institution_id:a,module_enabled:true},{id:ob,name:'Beta',display_name:'Beta',logo_url:'',master_institution_id:b,module_enabled:true},{id:oc,name:'Forbidden',display_name:'Forbidden',logo_url:'',master_institution_id:c,module_enabled:true}];
const scope=[{institution_id:a,name:'Alpha',role:'manager'},{institution_id:b,name:'Beta',role:'teacher'},{institution_id:c,name:'Forbidden',role:'master'}];
function result(rows){const keys=Object.keys(rows[0]||{});return Response.json({fields:keys.map(k=>({name:k,dataTypeID:typeof rows[0][k]==='boolean'?16:25})),rows:rows.map(r=>keys.map(k=>r[k]===null||r[k]===undefined?null:String(r[k]))),rowCount:rows.length,command:'SELECT'})}
globalThis.fetch=async(input,options)=>{
 const url=String(input instanceof URL?input.href:typeof input==='string'?input:input.url);
 if(url==='https://no-auth.invalid/jwks')return Response.json({keys:[JSON.parse(process.env.NEXUS_TEST_JWK)]});
 if(url.includes('/v1/nexus/context')){
  const auth=new Headers(options.headers).get('Authorization'),who=decodeJwt(auth.split(' ')[1]).sub;
  if(who!==member&&who!==master)return Response.json({error:'unverified'},{status:403});
  return Response.json({scope:'nexus-context-v1',authenticated:true,user_id:who,master:who===master,email:'synthetic@example.test',display_name:'Synthetic',institutions:who===master?scope.map(x=>({...x,role:'master'})):scope.slice(0,2)})
 }
 if(url==='https://api.invalid/sql'){
  const {query,params}=JSON.parse(options.body);
  const subject=params.find(x=>x===member||x===master);
  if(query.includes('o.master_institution_id,o.module_enabled,m.role,m.active')){
   const org=orgs.find(x=>params.includes(x.id));return result(org?[{master_institution_id:org.master_institution_id,module_enabled:true,role:subject===master?null:org.id===oa?'manager':'admin',active:subject===master?null:true}]:[])
  }
  if(query.includes('m.role AS local_role')){
   return result(orgs.map(o=>({...o,local_role:subject===master?null:o.id===oa?'manager':'admin',active:subject===master?null:true})))
  }
  if(query.includes('WHERE master_institution_id=')){const org=orgs.find(x=>params.includes(x.master_institution_id));return result(org?[org]:[])}
  if(query.includes('SELECT role,active FROM teamhub.memberships'))return result(subject===master?[]:[{role:params.includes(oa)?'manager':'admin',active:true}]);
  if(query.includes('SELECT')&&query.includes('teamhub.projects'))return result([]);
  return Response.json({message:'Unrecognized fake SQL '+query.slice(0,80)},{status:400})
 }
 // Any unrecognized destination is fail-closed; only local test process may be used.
 if(url.startsWith('http://127.0.0.1:'))return original(input,options);
 throw Error('Test rejected external request')
}
