import {neon} from '@neondatabase/serverless';
// No direct table privileges required. Inputs bound as parameters; actor/scope supplied by verified Portal.
const call=(query,text,args)=>query(text,args).then(r=>{const rows=Array.isArray(r)?r:r.rows;return rows?.[0]?.result??null});
export function makeRegistry(query){return {
 get:(scope,instance)=>call(query,'SELECT anna_commerce_provisioning.get_installation($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result',[scope.organization,scope.store,instance,scope.subject]),
 register:(scope,instance)=>call(query,'SELECT anna_commerce_provisioning.register_installation($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result',[scope.organization,scope.store,instance,scope.subject]),
 status:(scope,instance,revision,status,reason)=>call(query,'SELECT anna_commerce_provisioning.set_installation_status($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text,$7::text) AS result',[scope.organization,scope.store,instance,scope.subject,revision,status,reason]),
 grant:(scope,p,revision,keyId,digest)=>call(query,'SELECT anna_commerce_provisioning.record_grant($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::uuid,$7::bigint,$8::bigint,$9::text,$10::text) AS result',[scope.organization,scope.store,p.instance,scope.subject,revision,p.jti,p.iat,p.exp,keyId,digest])
}}
export function registryFromEnv(env){if(env.REGISTRY_ENABLED!=='true'||typeof env.REGISTRY_DATABASE_URL!=='string'||!env.REGISTRY_DATABASE_URL)throw Object.assign(Error('Cadastro central ainda não habilitado.'),{status:503});const sql=neon(env.REGISTRY_DATABASE_URL);return makeRegistry((q,args)=>sql.query(q,args))}
