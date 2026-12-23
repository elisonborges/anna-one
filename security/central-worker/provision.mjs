// Generates the exact SQL grant matrix. Production requires all objects to exist.
import {readFileSync} from "node:fs";
const manifest=JSON.parse(readFileSync(new URL("./allowlist.json",import.meta.url)));
export const role=manifest.role;
export const quote=s=>'"'+s.replaceAll('"','""')+'"';
export const qualified=s=>s.split('.').map(quote).join('.');
export const roleSql=`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`;
export const statements=()=>{
 const stmts=[];
 for(const schema of manifest.schemas)stmts.push({kind:'schema',name:schema,sql:`GRANT USAGE ON SCHEMA ${quote(schema)} TO ${role}`});
 for(const [name,{ops,rls}] of Object.entries(manifest.relations)){
  stmts.push({kind:'relation',name,sql:`GRANT ${ops.join(', ')} ON TABLE ${qualified(name)} TO ${role}`});
  if(rls)for(const op of ops){
   // Service-specific policies preserve existing application-level institution checks.
   // No policy is changed for authenticated users or other services.
   const clauses=op==='INSERT'?'WITH CHECK (true)':op==='UPDATE'?'USING (true) WITH CHECK (true)':'USING (true)';
   stmts.push({kind:'policy',name,sql:`CREATE POLICY anna_central_${op.toLowerCase()} ON ${qualified(name)} FOR ${op} TO ${role} ${clauses}`});
  }
 }
 stmts.push({kind:'auth',name:'neon_auth.user',sql:`GRANT SELECT (${manifest.authColumns.map(quote).join(', ')}) ON neon_auth."user" TO ${role}`});
 for(const name of manifest.sequences)stmts.push({kind:'sequence',name,sql:`GRANT USAGE ON SEQUENCE ${qualified(name)} TO ${role}`});
 for(const {name,args} of manifest.functions)stmts.push({kind:'function',name,args,sql:`GRANT EXECUTE ON FUNCTION ${qualified(name)}(${args}) TO ${role}`});
 return stmts;
};
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
 console.log('-- Provisionamento restrito; sem ativar conexão existente. Executar em transação.\n'+roleSql+';');
 for(const {sql} of statements())console.log(sql+';');
}
