// Separate, bounded historical reconciliation. It never changes the forward cursor.
import {normalizeBatch} from './collector-contract.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id=v=>{if(!/^\d{1,18}$/.test(String(v)))throw Error('invalid reconciliation id');return BigInt(v)};
const category=(e,fallback)=>e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':e?.code==='42501'?'authorization_changed':fallback;
export function reconcileBatch(rows,s){
 let from=new Date(s.window_from).getTime(),to=new Date(s.window_to).getTime();if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from||to-from>48*3600000)throw Error('invalid historical window');
 const b=normalizeBatch(rows,{...s,cursor_id:'0'});if(b.some(e=>BigInt(e.source_id)<=id(s.cursor_id)||Date.parse(e.occurred_at)<from||Date.parse(e.occurred_at)>=to))throw Error('reference outside historical cursor/window');return b;
}
export async function reconcile({central,sources,logger=console.log}){
 let plan;try{plan=await central.plan()}catch{logger('Reconciliação: plano indisponível.');return {ok:0,failed:1,pending:0}}
 if(!Array.isArray(plan)||plan.length>20||plan.some(s=>!UUID.test(s.institution_id||'')||!['flow','display'].includes(s.source)||!/^\d{1,18}$/.test(String(s.generation))||String(s.generation)==='0'||!/^\d{1,18}$/.test(String(s.cursor_id)))){logger('Reconciliação: plano inválido. Nenhuma origem consultada.');return {ok:0,failed:1,pending:0}}
 const stats={ok:0,failed:0,pending:0};
 for(const scope of plan){
  let reason=null,batch;
  if(!sources[scope.source])reason='config_missing';
  else{try{
   const from=new Date(scope.window_from).toISOString(),to=new Date(scope.window_to).toISOString();
   if(Date.parse(to)-Date.parse(from)>48*3600000||Date.parse(to)<=Date.parse(from))throw Error('invalid window');
   const rows=await sources[scope.source](scope.institution_id,from,to,String(scope.cursor_id),100);
   try{batch=reconcileBatch(rows,scope)}catch{reason='source_invalid'}
  }catch(e){reason=category(e,'source_unavailable')}}
  if(!reason){try{const r=await central.commit(scope,batch);if(typeof r?.completed!=='boolean'||Number(r.registered)+Number(r.already_registered)!==batch.length)throw Error('invalid receipt');stats.ok++;if(!r.completed)stats.pending++;logger(scope.source+' reconciliação: '+Number(r.registered)+' novas, '+Number(r.already_registered)+' existentes; '+(r.completed?'janela concluída.':'continuação pendente.'));continue}catch(e){reason=category(e,'central_commit_failed')}}
  try{const prior=await central.failure(scope,reason);if(prior==='ok'){stats.ok++;logger(scope.source+' reconciliação: recibo anterior confirmado.');continue}}catch{logger(scope.source+' reconciliação: registro de falha indisponível.')}
  stats.failed++;logger(scope.source+' reconciliação: falha '+reason+'; janela preservada.');
 }
 if(!plan.length)logger('Reconciliação: nenhuma janela devida.');
 return stats;
}
