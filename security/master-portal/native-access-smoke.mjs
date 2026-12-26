// Stage 11: read-only, no credentials, fixed first-party routes; never reads response bodies.
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const central='https://anna-one-auditoria.elisonborg.workers.dev';
export const routes=Object.freeze([
 ['Master',central+'/v1/admin/authorize','central'],
 ['Portal institucional',central+'/v1/institution/me','central'],
 ['Gestão de usuários',central+'/v1/admin/organization-users','central'],
 ['Flow',central+'/v1/flow/context','central específica'],
 ['Nexus',central+'/v1/nexus/context','central específica'],
 ['Agenda',central+'/v1/agenda/access','central específica'],
 ['Classroom','https://anna-classroom-api.onrender.com/v1/access','nativa'],
 ['Inventory','https://anna-inventory-homolog.elisonborg.workers.dev/api/v1/context','nativa'],
 ['Recepção','https://recepcao.annaone.com.br/api/context','nativa'],
 ['Service Desk','https://anna-service-desk-api.elisonborg.workers.dev/api/v1/auth/profile','nativa'],
 ['Service Desk chamados','https://anna-service-desk-api.elisonborg.workers.dev/api/v1/tickets','nativa'],
 ['Display','https://display.annaone.com.br/api/session','nativa'],
 ['Business','https://anna-one-business.elisonborg.workers.dev/v1/master-registry','nativa'],
 ['Analytics','https://anna-analytics.elisonborg.workers.dev/v1/portal/context','nativa'],
 ['Connect','https://tnvghprwltbziivlxeod.supabase.co/functions/v1/anna-connect-institutions?mode=governance_context','nativa']
].map(x=>Object.freeze(x)));
const origin='https://annaone.com.br';
// A deliberately invalid synthetic JWT, not derived from any actual account.
const invalid='eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJzdGFnZTExLWZpeHR1cmUiLCJleHAiOjQxMDI0NDQ4MDB9.invalid';
export function classify(status){
 if(status===401||status===403)return 'bloqueado';
 if(status===429||status>=500||status===null)return 'inconclusivo';
 return 'não confirmado';
}
export async function probe(route,mode,fetcher=fetch){
 const [module,url,scope]=route;
 const headers={Origin:origin,Accept:'application/json'};
 if(mode==='credencial-invalida')headers.Authorization='Bearer '+invalid;
 try{
  const response=await fetcher(url,{method:'GET',headers,credentials:'omit',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(45000)});
  // Do not consume protected data, tokens, error bodies, or headers.
  await response.body?.cancel().catch(()=>{});
  return {module,scope,mode,status:response.status,result:classify(response.status)};
 }catch{return {module,scope,mode,status:null,result:'inconclusivo'}}
}
export async function checkAll(fetcher=fetch){
 const results=[];
 // Groups of three avoid burst traffic; each route receives two requests at most.
 for(let i=0;i<routes.length;i+=3){
  const group=routes.slice(i,i+3);
  for(const mode of ['sem-credencial','credencial-invalida'])results.push(...await Promise.all(group.map(r=>probe(r,mode,fetcher))));
 }
 return {checked:results.length,blocked:results.filter(r=>r.result==='bloqueado').length,inconclusive:results.filter(r=>r.result==='inconclusivo').length,unconfirmed:results.filter(r=>r.result==='não confirmado').length,results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const summary=await checkAll();
 console.log(JSON.stringify(summary,null,2));
 if(summary.blocked!==summary.checked)process.exitCode=1;
}
