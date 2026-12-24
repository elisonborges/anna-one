// Master-only source governance; the server computes the effective grant, not the browser.
const reasons={enable:[['pilot_authorized','Piloto autorizado'],['operational_release','Liberação operacional']],disable:[['operational_pause','Pausa operacional'],['security_review','Revisão de segurança'],['pilot_closed','Encerramento do piloto'],['maintenance','Manutenção']]};
const asRevision=v=>{if(typeof v==='string'&&/^\d+$/.test(v))v=Number(v);return Number.isSafeInteger(v)&&v>=0?v:null};
export function mountSourceGovernance({document,worker,getToken,institutions,fetcher=fetch,confirmChange=msg=>document.defaultView.confirm(msg)}){
 const el=id=>document.getElementById(id),selector=el('source-policy-institution'),status=el('source-policy-status'),rows=el('source-policy-rows'),refresh=el('source-policy-refresh');
 for(const org of institutions){const o=document.createElement('option');o.value=org.id;o.textContent=org.name;selector.append(o)}
 let generation=0,busy=false,controller=null;
 const say=t=>{status.textContent=t},clear=()=>{rows.replaceChildren()};
 const control=()=>{refresh.disabled=busy;for(const b of rows.querySelectorAll('button'))b.disabled=busy||b.dataset.blocked==='true';for(const select of rows.querySelectorAll('select'))select.disabled=busy};
 async function request(method,body,scope,requestSignal){
  const token=await getToken();if(!token)throw Error('Sessão do Portal expirada.');
  const url=worker+'/v1/admin/audit-sources'+(method==='GET'?'?'+new URLSearchParams({institution_id:scope}):'');
  const r=await fetcher(url,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:requestSignal});
  if(!r.ok)throw Error(r.status===401||r.status===403?'Acesso ou fonte não autorizada.':r.status===409?'Política foi alterada; consulte novamente.':'Não foi possível consultar ou salvar a fonte.');
  return r.json();
 }
 function field(tr,value){const td=document.createElement('td');td.textContent=value;tr.append(td);return td}
 function render(items,scope){
  if(!Array.isArray(items))throw Error('Resposta inválida da governança.');
  clear();for(const item of items){
   const revision=asRevision(item.revision);if(revision===null||typeof item.source!=='string'||typeof item.requested!=='boolean'||typeof item.effective!=='boolean')throw Error('Resposta inválida da governança.');
   const tr=document.createElement('tr');field(tr,item.label||item.source);field(tr,item.adapter_ready?'Adaptador pronto':'Contrato pendente');field(tr,item.module_released?'Liberado no Portal':'Não liberado no Portal');field(tr,item.effective?'Ativa':item.requested?'Bloqueada pela autorização':'Desativada');field(tr,String(revision));
   const c=field(tr,'');const target=!item.requested;const option=document.createElement('select');option.setAttribute('aria-label','Motivo · '+item.label);
   for(const [v,l] of reasons[target?'enable':'disable']){const op=document.createElement('option');op.value=v;op.textContent=l;option.append(op)}
   const btn=document.createElement('button');btn.type='button';btn.textContent=target?'Liberar fonte':'Revogar fonte';btn.dataset.blocked=String(target&&(!item.adapter_ready||!item.module_released));btn.disabled=btn.dataset.blocked==='true';c.append(option,btn);btn.addEventListener('click',()=>change(item,scope,revision,target,option.value));rows.append(tr)
  }
 }
 async function load(){
  const scope=selector.value,id=++generation;controller?.abort();controller=new AbortController();busy=true;clear();control();say('Consultando políticas…');
  if(!scope){busy=false;control();say('Selecione uma instituição.');return}
  try{const r=await request('GET',null,scope,controller.signal);if(id!==generation||scope!==selector.value)return;render(r.items,scope);say('Políticas consultadas. Coleta piloto agendada para Flow e Display; liberação de outras fontes não inicia coleta automática.')}
  catch(e){if(id===generation){clear();say(e.message)}}
  finally{if(id===generation){busy=false;control()}}
 }
 async function change(item,scope,revision,target,reason){
  if(busy||scope!==selector.value||!confirmChange((target?'Liberar':'Revogar')+' a fonte '+item.label+' nesta instituição? A operação não altera registros anteriores.'))return;
  const id=++generation;busy=true;controller=new AbortController();control();say('Registrando política…');
  try{await request('PUT',{institution_id:scope,source:item.source,enabled:target,revision,reason,confirmed:true},scope,controller.signal);if(id===generation&&scope===selector.value)await load()}
  catch(e){if(id===generation){clear();say(e.message);busy=false;control()}}
 }
 selector.addEventListener('change',load);refresh.addEventListener('click',load);
 control();say('Selecione uma instituição.');return {load};
}
