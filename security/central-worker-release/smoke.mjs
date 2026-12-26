import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const ORIGIN='https://annaone.com.br';
const WORKER='https://anna-one-auditoria.elisonborg.workers.dev';
export const protectedRoutes=['/v1/admin/authorize','/v1/admin/institutions','/v1/admin/modules','/v1/admin/audit-logs','/v1/master-invitation','/v1/admin/institutions/00000000-0000-4000-8000-000000000000/commercial-sources','/v1/flow/context'];
export async function smokeCentral(fetcher=fetch){
 const options={method:'GET',headers:{Origin:ORIGIN,Accept:'application/json'},redirect:'manual',cache:'no-store'};
 const request=path=>fetcher(WORKER+path,{...options,signal:AbortSignal.timeout(15000)});
 const health=await request('/health/db');
 if(health.status!==200)throw Error('Saúde do banco não confirmada (HTTP '+health.status+')');
 const body=await health.json();if(body?.database!=='connected')throw Error('Saúde do banco não confirmada');
 const results=await Promise.all(protectedRoutes.map(async path=>{
  try{const r=await request(path);return {route:path,status:r.status,blocked:r.status===401||r.status===403}}catch{return {route:path,status:null,blocked:false}}
 }));
 return {ok:results.every(x=>x.blocked),database:'connected',checks:results,credentials:false,writes:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{const r=await smokeCentral();console.log(JSON.stringify(r,null,2));if(!r.ok)process.exitCode=1;}catch(e){console.error('Falha de conferência pública:',e instanceof Error?e.message:'indisponível');process.exitCode=1;}
}
