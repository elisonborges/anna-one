// Protected Master monitoring, server-derived status; no raw events, credentials or payloads.
const HEALTH={ok:'Em dia',late:'Atrasada',failed:'Falha',blocked:'Bloqueada',never:'Aguardando primeira coleta'};
const RECON={never:'Não iniciada',idle:'Janela concluída',running:'Em andamento',failed:'Falha; retomada pendente'};
const ERRORS={source_unavailable:'Origem indisponível',source_invalid:'Resposta da origem inválida',central_commit_failed:'Confirmação central indisponível',authorization_changed:'Autorização alterada',timeout:'Tempo limite',config_missing:'Configuração ausente'};
const SOURCE={flow:'AnnA Flow',display:'AnnA Display'};
const date=v=>{if(!v)return '—';const d=new Date(v);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',dateStyle:'short',timeStyle:'short'}).format(d):'—'};
const name=s=>SOURCE[s]||'Fonte';
const num=v=>String(v??'—');
export function mountCollectionMonitor({document,worker,getToken,institutions,fetcher=fetch}){
 const $=id=>document.getElementById(id),selector=$('collection-monitor-institution'),refresh=$('collection-monitor-refresh'),status=$('collection-monitor-status'),summary=$('collection-monitor-summary'),sources=$('collection-monitor-sources'),runs=$('collection-monitor-runs'),reconciliations=$('collection-monitor-reconciles');
 for(const org of institutions){const o=document.createElement('option');o.value=org.id;o.textContent=org.name;selector.append(o)}
 let epoch=0,controller=null;const clear=()=>{summary.replaceChildren();sources.replaceChildren();runs.replaceChildren();reconciliations.replaceChildren()};
 const add=(parent,tag,text)=>{const e=document.createElement(tag);e.textContent=text;parent.append(e);return e};
 const row=(body,values)=>{const e=document.createElement('tr');for(const v of values)add(e,'td',String(v??'—'));body.append(e)};
 const empty=(body,n,text)=>{const e=document.createElement('tr');const c=add(e,'td',text);c.colSpan=n;body.append(e)};
 const stat=(label,value)=>{const box=add(summary,'div','');box.className='audit-monitor-stat';add(box,'span',label);add(box,'strong',value)};
 function render(s){
  if(!s||!Array.isArray(s.sources)||!Array.isArray(s.runs)||!Array.isArray(s.reconciliation_batches)||s.sources.length>20||s.runs.length>10||s.reconciliation_batches.length>10)throw Error('Resposta de monitoramento inválida.');
  clear();stat('Fontes automáticas',s.sources.length);stat('Em dia',s.sources.filter(x=>x.health==='ok').length);stat('Falhas / atraso',s.sources.filter(x=>['late','failed'].includes(x.health)).length);stat('Reconciliação concluída',s.sources.filter(x=>x.reconciliation==='idle').length);
  for(const x of s.sources)row(sources,[name(x.source),HEALTH[x.health]||'Indefinido',date(x.last_checked_at),date(x.last_success_at),num(x.cursor_id),ERRORS[x.last_error]||'—',RECON[x.reconciliation]||'Indefinida',date(x.last_completed_at),ERRORS[x.reconciliation_error]||'—']);
  for(const x of s.runs)row(runs,[name(x.source),date(x.checked_at),x.status==='ok'?'Concluída':'Falha',num(x.inspected),num(x.registered),num(x.already_registered),num(x.cursor_after),x.bounded?'Limite atingido':'Não',ERRORS[x.failure_code]||'—']);
  for(const x of s.reconciliation_batches)row(reconciliations,[name(x.source),date(x.checked_at),num(x.generation),num(x.inspected),num(x.registered),num(x.already_registered),x.completed?'Concluída':'Continuação']);
  if(!s.sources.length)empty(sources,9,'Nenhuma fonte automática provisionada nesta instituição.');
  if(!s.runs.length)empty(runs,9,'Nenhuma execução registrada no escopo.');
  if(!s.reconciliation_batches.length)empty(reconciliations,7,'Nenhuma reconciliação registrada no escopo.');
  status.textContent='Consultado em '+date(s.checked_at)+' · intervalo previsto de '+Number(s.interval_hours||4)+' horas. Estado calculado no servidor.';
 }
 async function load(){
  const scope=selector.value,gen=++epoch;controller?.abort();controller=new AbortController();clear();refresh.disabled=true;
  if(!scope){status.textContent='Selecione uma instituição.';refresh.disabled=false;return}
  status.textContent='Consultando acompanhamento…';
  try{const token=await getToken();if(gen!==epoch)return;const response=await fetcher(worker+'/v1/admin/audit-collection?'+new URLSearchParams({institution_id:scope}),{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:controller.signal});if(gen!==epoch)return;if(!response.ok)throw Error(response.status===401||response.status===403?'Sessão ou autorização Master não confirmada.':'Monitor de auditoria indisponível.');const s=await response.json();if(gen!==epoch)return;render(s)}catch(e){if(gen===epoch){clear();status.textContent=e.message}}finally{if(gen===epoch)refresh.disabled=false}
 }
 selector.addEventListener('change',load);refresh.addEventListener('click',load);return {load};
}
