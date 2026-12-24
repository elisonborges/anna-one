// AnnA Auditoria 1.2.1: read-only Master projection. No token or report in browser storage.
export const formatDate=value=>{
 const date=new Date(value);return Number.isFinite(date.getTime())?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',dateStyle:'short',timeStyle:'medium'}).format(date):'Data indisponível';
};
const display=value=>typeof value==='string'||typeof value==='number'?String(value):'';
export function project(item){
 if(!item||typeof item.action!=='string'||!item.action||typeof item.entity_type!=='string'||!item.entity_type||typeof item.occurred_at!=='string'||!Number.isFinite(new Date(item.occurred_at).getTime()))throw Error('Resposta de auditoria inválida.');
 const projectedActor=display(item.actor_email);const isReference=item.entity_type==='module_event_reference';const actorLabel=isReference&&(!projectedActor||['Sistema / usuário removido','Sistema','—'].includes(projectedActor))?'Ator central não confirmado':projectedActor||'Sistema / usuário removido';
 return [formatDate(item.occurred_at),actorLabel,display(item.institution_name)||'—',display(item.action),display(item.entity_type)+(item.entity_id?' · '+display(item.entity_id):'')];
}
export function csvRows(rows){
 const field=v=>{let s=String(v??'');if(/^[\s\uFEFF]*[=+\-@\t\r\n]/u.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};
 return '\uFEFF'+[['Data e hora (Brasília)','Responsável','Instituição','Ação','Registro'],...rows].map(row=>row.map(field).join(';')).join('\r\n')+'\r\n';
}
export function mountAudit({document,worker,getToken,institutions,fetcher=fetch,exporter=null}){
 const $=id=>document.getElementById(id);
 const institution=$('audit-institution'),action=$('audit-action'),rowsEl=$('audit-rows'),status=$('audit-status'),search=$('audit-search'),more=$('audit-more'),exportBtn=$('audit-export'),count=$('audit-count'),scope=$('audit-scope');
 for(const org of institutions){const option=document.createElement('option');option.value=org.id;option.textContent=org.name;institution.append(option)}
 let rows=[],cursor=null,used=new Set(),query=null,epoch=0,busy=false,controller=null,completed=false;
 const sync=()=>{search.disabled=busy;more.disabled=busy||!cursor;more.hidden=!cursor;exportBtn.disabled=busy||rows.length===0;count.textContent=String(rows.length);scope.textContent=query?((query.institution_id?institution.options[institution.selectedIndex]?.textContent:'Todas as instituições')+' · '+(query.action?'Ação: '+query.action:'Todas as ações')):'Nenhum filtro consultado'};
 const say=t=>{status.textContent=t};
 function reset(message='Filtros alterados. Consulte o histórico novamente.'){
  ++epoch;controller?.abort();controller=null;rows=[];cursor=null;used=new Set();query=null;busy=false;completed=false;rowsEl.replaceChildren();say(message);sync();
 }
 const filters=()=>({action:action.value.trim().slice(0,100),institution_id:institution.value});
 function render(){
  rowsEl.replaceChildren();
  for(const values of rows){const row=document.createElement('tr');for(const val of values){const td=document.createElement('td');td.textContent=val;row.append(td)}rowsEl.append(row)}
  if(!rows.length&&completed){const row=document.createElement('tr'),td=document.createElement('td');td.colSpan=5;td.textContent='Nenhum evento registrado para os filtros consultados.';row.append(td);rowsEl.append(row)}
 }
 async function load(append=false){
  if(busy)return;
  if(append&&(!query||!cursor))return;
  if(!append){reset('Consultando histórico…');query=filters()}
  const id=++epoch;const before=append?cursor:null;busy=true;controller=new AbortController();sync();say('Consultando histórico…');
  try{
   if(before&&used.has(before))throw Error('Cursor repetido. Faça uma nova consulta.');
   const params=new URLSearchParams();for(const [key,val] of Object.entries(query))if(val)params.set(key,val);if(before)params.set('before',before);
   const jwt=await getToken();if(id!==epoch)return;
   if(typeof jwt!=='string'||!jwt)throw Error('Sessão do Portal inválida ou expirada.');
   const response=await fetcher(worker+'/v1/admin/audit-logs?'+params,{headers:{Authorization:'Bearer '+jwt},cache:'no-store',signal:controller.signal});
   if(id!==epoch)return;
   if(!response.ok)throw Error(response.status===401||response.status===403?'Sessão ou autorização Master não confirmada. Entre novamente pelo Portal.':'Consulta indisponível (HTTP '+response.status+').');
   const data=await response.json();if(id!==epoch)return;
   if(!Array.isArray(data.items))throw Error('Resposta de auditoria inválida.');
   const projected=data.items.map(project);
   const next=data.next_cursor==null||data.next_cursor===''?null:typeof data.next_cursor==='string'||typeof data.next_cursor==='number'?String(data.next_cursor):null;
   if(next&&(next===before||used.has(next)))throw Error('Cursor repetido. Faça uma nova consulta.');
   if(before)used.add(before);
   rows=append?rows.concat(projected):projected;cursor=next;completed=true;render();say(rows.length+' registro(s) exibido(s)'+(cursor?' · há mais resultados.':' · consulta concluída.'));
  }catch(e){if(id===epoch)reset(e.message||'Falha ao consultar o histórico.')}
  finally{if(id===epoch){busy=false;controller=null;sync()}}
 }
 function exportCurrent(){
  if(busy||!query||!rows.length)return;
  const data=csvRows(rows),filename='anna-auditoria-registros-carregados.csv';
  if(exporter){exporter(data,filename);return}
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 search.addEventListener('click',()=>load());more.addEventListener('click',()=>load(true));exportBtn.addEventListener('click',exportCurrent);
 action.addEventListener('input',()=>reset());institution.addEventListener('change',()=>reset());
 // Refresh authorization before each server read; clear loaded records when the page is closed or navigated away.
 document.defaultView?.addEventListener('pagehide',()=>reset('Sessão encerrada. Faça nova consulta.'));
 sync();return {load,reset,exportCurrent};
}
