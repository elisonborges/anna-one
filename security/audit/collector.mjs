// AnnA Auditoria v1.4. Only minimal source projections; no raw errors, payloads or URLs in logs.
import {randomUUID} from 'node:crypto';
import {neon} from '@neondatabase/serverless';
import {pathToFileURL} from 'node:url';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID=/^[1-9][0-9]{0,17}$/;
const actions={flow:new Set(['portal_institution_projected','display_screen_link','display_screen_revoked','issue','call','finish']),display:new Set(['credential_created','paired','rebound','revoked'])};
const allowedKeys=new Set(['source','source_id','action','occurred_at','institution_id','actor_id']);
const integer=v=>{const s=String(v);if(!/^\d{1,18}$/.test(s))throw Error('invalid cursor');return BigInt(s)};
export function normalizeBatch(rows,scope){
 if(!Array.isArray(rows)||rows.length>100)throw Error('invalid batch');
 let previous=integer(scope.cursor_id);previous=previous>50n?previous-50n:0n;
 return rows.map(r=>{
  if(!r||typeof r!=='object'||Object.keys(r).some(k=>!allowedKeys.has(k))||r.source!==scope.source||r.institution_id!==scope.institution_id||!actions[r.source]?.has(r.action)||!ID.test(String(r.source_id))||(r.actor_id!==null&&!UUID.test(r.actor_id||'')))throw Error('invalid reference');
  const id=BigInt(r.source_id);if(id<=previous)throw Error('invalid source order');previous=id;
  const d=new Date(r.occurred_at);if(!Number.isFinite(d.getTime()))throw Error('invalid timestamp');
  return {source:r.source,source_id:String(r.source_id),action:r.action,occurred_at:d.toISOString(),institution_id:r.institution_id,actor_id:r.actor_id};
 });
}
const codeOf=(e,fallback)=>e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':e?.code==='42501'?'authorization_changed':fallback;
export async function collect({central,sources,logger=console.log,makeId=randomUUID}){
 let plan;try{plan=await central.plan()}catch{logger('Central: plano indisponível. Nenhuma origem consultada.');return {failed:1,ok:0,skipped:0}}
 if(!Array.isArray(plan)||plan.length>20||plan.some(s=>!UUID.test(s.institution_id||'')||!actions[s.source]||typeof s.effective!=='boolean'||!/^\d{1,18}$/.test(String(s.cursor_id)))){logger('Central: plano inválido. Nenhuma origem consultada.');return {failed:1,ok:0,skipped:0}}
 const stats={failed:0,ok:0,skipped:0};
 for(const scope of plan){
  if(!scope.effective){stats.skipped++;logger(scope.source+': política bloqueada; sem leitura da origem.');continue}
  const run=makeId(),cursor=String(scope.cursor_id),after=integer(cursor)>50n?(integer(cursor)-50n).toString():'0';
  let failure=null,batch;
  if(!sources[scope.source])failure='config_missing';
  else {
   try{const raw=await sources[scope.source](scope.institution_id,after,100);try{batch=normalizeBatch(raw,scope)}catch{failure='source_invalid'}}catch(e){failure=codeOf(e,'source_unavailable')}
  }
  if(!failure){
   try{
    const result=await central.commit(scope,run,cursor,batch);
    if(result?.status!=='ok'||!Number.isInteger(Number(result.registered))||!Number.isInteger(Number(result.already_registered))||Number(result.registered)+Number(result.already_registered)!==batch.length)throw Error('invalid checkpoint');
    stats.ok++;logger(scope.source+': '+Number(result.registered)+' novas, '+Number(result.already_registered)+' existentes, '+batch.length+' examinadas'+(result.bounded?' (limite atingido)':'')+'.');continue;
   }catch(e){failure=codeOf(e,'central_commit_failed')}
  }
  try{const recovered=await central.failure(scope,run,cursor,failure);if(recovered==='ok'){stats.ok++;logger(scope.source+': confirmação anterior recuperada.');continue}}catch{logger(scope.source+': registro de falha central indisponível.')}
  stats.failed++;logger(scope.source+': falha '+failure+'; cursor não avançado pelo coletor.');
 }
 return stats;
}
function safeDb(url){
 if(!url)return null;const u=new URL(url);if(u.protocol!=='postgresql:'||!u.hostname.endsWith('.neon.tech')||!u.username||!u.password)throw Error('invalid connection configuration');return neon(url);
}
const rpc=(db,q,p=[])=>db.query(q,p,{fetchOptions:{signal:AbortSignal.timeout(20000)}});
export function makeConnections(env){
 const centralDb=safeDb(env.ANNA_AUDIT_CENTRAL_DB);
 if(!centralDb)throw Error('missing central configuration');
 const flow=safeDb(env.ANNA_AUDIT_FLOW_DB),display=safeDb(env.ANNA_AUDIT_DISPLAY_DB);
 const central={
  plan:()=>rpc(centralDb,'SELECT * FROM anna_audit.collector_plan_v1()'),
  commit:async(s,id,cursor,batch)=>(await rpc(centralDb,'SELECT * FROM anna_audit.collector_commit_v1($1::uuid,$2,$3::uuid,$4::bigint,$5::jsonb)',[s.institution_id,s.source,id,cursor,JSON.stringify(batch)]))[0],
  failure:async(s,id,cursor,code)=>(await rpc(centralDb,'SELECT anna_audit.collector_failure_v1($1::uuid,$2,$3::uuid,$4::bigint,$5) AS status',[s.institution_id,s.source,id,cursor,code]))[0]?.status
 };
 const sources={...(flow?{flow:(i,a,l)=>rpc(flow,'SELECT * FROM anna_audit_export.flow_v1($1::uuid,$2::bigint,$3::integer)',[i,a,l])}:{}),...(display?{display:(i,a,l)=>rpc(display,'SELECT * FROM anna_audit_export.display_v1($1::uuid,$2::bigint,$3::integer)',[i,a,l])}:{})};
 const reconciliation={central:{
  plan:()=>rpc(centralDb,'SELECT * FROM anna_audit.collector_reconcile_plan_v1()'),
  commit:async(s,b)=>(await rpc(centralDb,'SELECT * FROM anna_audit.collector_reconcile_commit_v1($1::uuid,$2,$3::bigint,$4::bigint,$5::jsonb)',[s.institution_id,s.source,String(s.generation),String(s.cursor_id),JSON.stringify(b)]))[0],
  failure:async(s,code)=>(await rpc(centralDb,'SELECT anna_audit.collector_reconcile_failure_v1($1::uuid,$2,$3::bigint,$4::bigint,$5) AS status',[s.institution_id,s.source,String(s.generation),String(s.cursor_id),code]))[0]?.status
 },sources:{...(flow?{flow:(i,f,t,a,l)=>rpc(flow,'SELECT * FROM anna_audit_export.flow_reconcile_v1($1::uuid,$2::timestamptz,$3::timestamptz,$4::bigint,$5::integer)',[i,f,t,a,l])}:{}),...(display?{display:(i,f,t,a,l)=>rpc(display,'SELECT * FROM anna_audit_export.display_reconcile_v1($1::uuid,$2::timestamptz,$3::timestamptz,$4::bigint,$5::integer)',[i,f,t,a,l])}:{})}};
 return {central,sources,reconciliation};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const c=makeConnections(process.env);const r=await collect(c);console.log('Total: '+r.ok+' concluídas, '+r.failed+' falhas, '+r.skipped+' bloqueadas.');if(r.failed){process.exitCode=1;console.log('Reconciliação adiada por falha da coleta principal.')}else{const {reconcile}=await import('./reconcile.mjs');const h=await reconcile(c.reconciliation);console.log('Reconciliação: '+h.ok+' lotes verificados, '+h.failed+' falhas, '+h.pending+' continuações.');if(h.failed)process.exitCode=1}}
 catch{console.error('Configuração ou execução do coletor indisponível. Nenhum segredo ou conteúdo foi registrado.');process.exitCode=1}
}
