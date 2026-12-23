const API='https://tnvghprwltbziivlxeod.supabase.co/functions/v1/anna-connect-institutions';
const authUrl='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
const $=id=>document.getElementById(id);
const contracts={"agenda-correspondence":"Agenda · Correspondência institucional","agenda-display":"Agenda → Display","classroom-display":"Classroom → Display","reception-flow":"Recepção → Flow","reception-display":"Recepção → Display","inventory-service-desk":"Inventory → Service Desk"};
const requestNames={none:"Sem solicitação",activation:"Solicitação de ativação",pause:"Solicitação de pausa"};
const actionNames={grant:"Acompanhamento liberado",revoke:"Acompanhamento revogado",review:"Solicitação analisada",request_activation:"Ativação solicitada",request_pause:"Pausa solicitada",withdraw:"Solicitação retirada"};
let jwt=null,auth=null,master=false,orgs=[],selected='',busy=false,sequence=0,locked=false,lastCheck=0;
function node(tag,text,cls){const x=document.createElement(tag);x.textContent=text;if(cls)x.className=cls;return x}
function clearRows(){$('cards').replaceChildren();$('history').replaceChildren();$('native-cards').replaceChildren();$('native-history').replaceChildren();$('native-panel').hidden=true;$('policy-panel').hidden=true;$('history-panel').hidden=true}
function block(message){locked=true;jwt=null;sequence++;clearRows();$('institution').replaceChildren();$('workspace').hidden=true;$('gate').hidden=false;$('gate-message').textContent=message;$('login').hidden=false;$('retry').hidden=false;$('role').textContent='';$('master-link').hidden=true;$('logout').hidden=true}
async function request(mode,{method='GET',institution='',body}={}){
 if(!jwt||locked)throw Error('sessao_indisponivel');
 const url=new URL(API);url.searchParams.set('mode',mode);if(institution)url.searchParams.set('institution_id',institution);
 const token=jwt;
 const res=await fetch(url,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout((mode.startsWith('governance_native')||mode==='governance_review_master')?65000:20000)});
 const data=await res.json().catch(()=>null);if(token!==jwt||locked)throw Error('sessao_indisponivel');
 return {http:res.status,data};
}
const mode=()=>master?'governance_master':'governance_institution';
function fillOrgs(items){orgs=items;const select=$('institution');select.replaceChildren(new Option('Selecione a instituição',''),...items.map(x=>new Option(x.name,x.id)));if(items.some(x=>x.id===selected))select.value=selected;else selected='';if(!selected&&items.length===1){selected=items[0].id;select.value=selected}}
function setBusy(value){busy=value;$('institution').disabled=value;$('refresh').disabled=value;$('native-refresh').disabled=value;for(const b of document.querySelectorAll('#cards button,#native-cards button,#native-history button'))b.disabled=value}
function button(label,action,row,cls=''){const b=node('button',label,cls);b.type='button';b.addEventListener('click',()=>mutate(action,row));return b}
function showRows(data){clearRows();if(!Array.isArray(data?.rows)||!Array.isArray(data?.history))throw Error('resposta_invalida');
 for(const row of data.rows){
  if(!Object.hasOwn(contracts,row.contract_code))continue;
  const c=node('article','','card');c.append(node('h3',contracts[row.contract_code]));
  const chips=node('div','','chips');chips.append(node('span',row.allowed?'Acompanhamento liberado':'Bloqueado','chip '+(row.allowed?'on':'')),node('span',requestNames[row.request_state]||'Sem solicitação','chip '+(row.request_state!=='none'?'pending':'')));c.append(chips);
  c.append(node('p','Revisão '+row.revision+(row.changed_at?' · '+new Date(row.changed_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):''),'muted'));
  const actions=node('div','','actions');
  if(master){actions.append(row.allowed?button('Revogar acompanhamento','revoke',row,'danger'):button('Liberar acompanhamento','grant',row));if(row.request_state!=='none')actions.append(button('Marcar análise concluída','review',row,'secondary'))}
  else if(row.allowed){if(row.request_state!=='activation')actions.append(button('Solicitar ativação','request_activation',row));if(row.request_state!=='pause')actions.append(button('Solicitar pausa','request_pause',row,'secondary'));if(row.request_state!=='none')actions.append(button('Retirar solicitação','withdraw',row,'secondary'))}
  c.append(actions);$('cards').append(c);
 }
 if(!$('cards').children.length)$('cards').append(node('p','Nenhum contrato liberado.','muted'));
 for(const item of data.history){const r=node('div','','history-row');const d=node('div','');d.append(node('strong',contracts[item.contract_code]||item.contract_code),node('div',(actionNames[item.action]||item.action)+' · '+(item.actor_role==='master'?'Master':'Administrador institucional'),'muted'));r.append(d,node('span',new Date(item.changed_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+' · Rev. '+item.revision));$('history').append(r)}
 if(!$('history').children.length)$('history').append(node('p','Nenhuma movimentação registrada.','muted'));
 $('policy-panel').hidden=false;$('history-panel').hidden=false;
}
async function load(refreshNative=true){const scope=selected,seq=++sequence;clearRows();$('message').textContent=scope?'Consultando permissões autorizadas…':'Selecione uma instituição.';if(!scope)return;
 setBusy(true);try{const r=await request(mode(),{institution:scope});if(seq!==sequence||scope!==selected)return;if(r.http===401||r.http===403){if(master)block('Permissão Master não confirmada.');else await recheck(true);return}if(r.http!==200)throw Error('indisponivel');showRows(r.data);$('native-panel').hidden=false;if(refreshNative)await loadNative();else $('native-message').textContent='Estado real não consultado nesta revisão. Use Consultar estado real.';$('message').textContent='Instituição selecionada: '+(orgs.find(x=>x.id===scope)?.name||'')+'. Nenhum módulo foi ativado por esta consulta.'}catch{if(seq===sequence)$('message').textContent='Não foi possível consultar as permissões. Tente novamente.'}finally{if(seq===sequence)setBusy(false)}}
async function mutate(action,row){if(busy||locked||!selected)return;const scope=selected;if(['grant','revoke','review'].includes(action)&&!confirm('Confirmar: '+actionNames[action]+' para '+contracts[row.contract_code]+' nesta instituição? Isso não altera a ativação no módulo de origem.'))return;setBusy(true);$('message').textContent='Registrando decisão…';
 try{const r=await request(mode(),{method:'POST',body:{institution_id:scope,contract:row.contract_code,action,expected_revision:row.revision}});
  if(scope!==selected||locked)return;if(r.http===403||r.http===401){if(master)block('Permissão Master não confirmada.');else await recheck(true);return}if(r.http===409){await load();$('message').textContent='Outra alteração ocorreu. Confira a revisão atual antes de tentar novamente.';return}if(r.http!==200||!r.data?.ok)throw Error('erro');await load();$('message').textContent='Decisão registrada. A ativação no módulo de origem não foi alterada.'
 }catch{if(!locked)$('message').textContent='Não foi possível concluir. Atualize as permissões antes de tentar novamente.'}finally{if(!locked)setBusy(false)}}

const nativeModes=()=>master?'governance_native_master':'governance_native_institution';
const nativeLabels={observed:'Política consultada',not_authorized:'Sem autorização no módulo de origem',unavailable:'Fonte indisponível',linked:'Correspondência registrada',unlinked:'Sem correspondência registrada',unit_control:'Controle por unidade no Service Desk'};
const modulesLinks={"agenda-correspondence":"admin.html#institutions","agenda-display":"https://agenda.annaone.com.br/display/","classroom-display":"https://classroom.annaone.com.br/#telas","reception-flow":"/reception/","reception-display":"/reception/","inventory-service-desk":"/service-desk/"};
function nativeCard(row){
 const card=node('article','','card');card.append(node('h3',contracts[row.contract_code]||row.contract_code));
 const chips=node('div','','chips');chips.append(node('span',nativeLabels[row.state]||'Fonte indisponível','chip'));
 if(row.state==='observed'){
  chips.append(node('span',row.enabled?'Habilitada na origem':'Desativada na origem','chip '+(row.enabled?'on':'')));
  if((row.enabled&&row.available===false)||(!row.enabled&&row.can_change===true&&row.can_enable===false))chips.append(node('span','Liberação de módulos pendente','chip pending'));
 }
 card.append(chips);
 if(row.state==='unit_control')card.append(node('p','A política depende da unidade e do perfil do Service Desk; não é inferida pela organização.','muted'));
 if(row.state==='unlinked')card.append(node('p','A correspondência continua no painel de instituições do Connect.','muted'));
 const actions=node('div','','actions');const link=node('a','Abrir controle de origem','btn secondary');link.href=row.contract_code==='agenda-display'?modulesLinks[row.contract_code]+'?institution_id='+encodeURIComponent(selected):(modulesLinks[row.contract_code]||'admin.html');actions.append(link);
 if(master&&row.state==='observed'&&row.can_change===true&&(row.enabled||row.can_enable===true)){
  const b=node('button',row.enabled?'Desativar na origem':'Habilitar na origem',row.enabled?'danger':'');b.type='button';b.addEventListener('click',()=>nativeMutate(row));actions.append(b)
 }
 card.append(actions);return card;
}
async function loadNative(){
 const scope=selected,seq=sequence;if(!scope||locked)return;
 $('native-cards').replaceChildren();$('native-history').replaceChildren();$('native-panel').hidden=false;$('native-message').textContent='Consultando as políticas efetivas nas fontes…';
 try{const r=await request(nativeModes(),{institution:scope});if(scope!==selected||seq!==sequence||locked)return;
  if(r.http===403||r.http===401){$('native-message').textContent='Sem autorização para consultar as fontes. Atualize as permissões.';return}
  if(r.http!==200||!Array.isArray(r.data?.rows))throw Error('source');
  for(const row of r.data.rows){if(Object.hasOwn(contracts,row.contract_code))$('native-cards').append(nativeCard(row))}
  
  if(master&&Array.isArray(r.data.recent)){
   $('native-history').append(node('h3','Comandos e reconciliação'));
   if(!r.data.recent.length)$('native-history').append(node('p','Nenhum comando nativo registrado nesta instituição.','muted'));
   for(const x of r.data.recent){
    const row=node('article','','history-row');const info=node('div','');
    const label={confirmed:'Confirmado',pending:'Pendente (não reenviar)',uncertain:'Resultado incerto',rejected:'Recusado'}[x.status]||x.status;
    info.append(node('strong',(contracts[x.contract_code]||x.contract_code)+' · '+(x.requested_enabled?'Habilitar':'Desativar')),node('div','Resultado original: '+label+' · '+new Date(x.created_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}),'muted'));
    const review=x.latest_review;
    if(review){const lab={matches_requested:'Estado atual coincide com o solicitado',differs_from_requested:'Estado atual diverge do solicitado',source_unavailable:'Fonte ainda sem resposta'}[review.outcome]||'Reconciliação registrada';info.append(node('div','Última conferência: '+lab+' · '+new Date(review.reviewed_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}),'muted'))}
    row.append(info);const actions=node('div','','actions');
    if(x.reviewable===true){const b=node('button','Conferir estado atual','secondary');b.type='button';b.addEventListener('click',()=>reviewCommand(x));actions.append(b)}
    if(x.status==='pending'&&x.reviewable!==true)info.append(node('div','Aguarde 3 minutos antes de conferir um comando pendente.','muted'));
    if(review?.event_id&&/^[1-9]\d{0,14}$/.test(String(review.event_id))){const link=node('a','Ver evento de conferência','btn secondary');link.href='admin.html?event_id='+encodeURIComponent(String(review.event_id))+'#events';actions.append(link)}
    row.append(actions);$('native-history').append(row)
   }
   if(r.data.review_history_limited)$('native-history').append(node('p','Histórico de conferências limitado aos 200 registros mais recentes.','muted'));
   $('native-history').append(node('p','Conferir o estado não reexecuta o comando nem altera seu resultado original. Divergências e indisponibilidade geram um evento técnico vinculado, sem abrir chamado automaticamente.','legend'))
  }
  $('native-message').textContent='Consulta em '+new Date(r.data.checked_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+'. Nenhuma mudança executada pela consulta.'
 }catch{if(scope===selected&&!locked)$('native-message').textContent='Não foi possível consultar o estado real. Não presuma ativação ou desativação.'}
}

async function reviewCommand(command){
 if(!master||busy||locked||!selected||command.reviewable!==true)return;
 const scope=selected;setBusy(true);$('native-message').textContent='Consultando o estado atual, sem reenviar o comando…';
 try{
  const r=await request('governance_review_master',{method:'POST',body:{institution_id:scope,operation_id:command.operation_id,review_id:crypto.randomUUID()}});
  if(scope!==selected||locked)return;await loadNative();
  if(r.http===200&&r.data?.ok){const names={matches_requested:'Estado atual coincide com o solicitado',differs_from_requested:'Estado atual diverge do solicitado',source_unavailable:'Fonte ainda não respondeu'};$('native-message').textContent=(names[r.data.result?.outcome]||'Conferência registrada')+'. O resultado original foi preservado.'}
  else $('native-message').textContent='Não foi possível registrar a conferência. Atualize a consulta antes de tentar novamente.'
 }catch{if(scope===selected&&!locked)$('native-message').textContent='Conferência indisponível. Nenhum comando foi reenviado.'}
 finally{if(!locked)setBusy(false)}
}

async function nativeMutate(row){
 if(!master||busy||locked||!selected||row.state!=='observed'||!row.can_change)return;
 const scope=selected,desired=!row.enabled,label=contracts[row.contract_code];
 if(!confirm((desired?'Habilitar':'Desativar')+' efetivamente '+label+' em '+orgs.find(x=>x.id===scope)?.name+'? '+(desired?'Nenhum aviso ou encaminhamento será enviado automaticamente.':'A desativação pode invalidar avisos e encaminhamentos vigentes na origem. O histórico será preservado.')))return;
 const operation=crypto.randomUUID();setBusy(true);$('native-message').textContent='Enviando comando único à fonte e verificando o resultado…';
 try{
  const r=await request('governance_native_master',{method:'POST',body:{institution_id:scope,contract:row.contract_code,operation_id:operation,enabled:desired,expected_enabled:row.enabled,expected_revision:row.revision}});
  if(scope!==selected||locked)return;
  await loadNative();
  if(r.http===200&&(r.data?.status==='confirmed'||r.data?.status==='unchanged'))$('native-message').textContent='Configuração confirmada na origem. '+(r.data?.audit_recorded===false?'Registro final do Connect indisponível; consulte a origem.':'');
  else $('native-message').textContent='Comando não confirmado ('+(r.data?.error||r.data?.status||'indisponível')+'). Confira o estado real antes de uma nova ação. Não há reenvio automático.'
 }catch{if(scope===selected&&!locked)$('native-message').textContent='Resultado incerto. Não reenviaremos automaticamente; consulte a origem antes de nova ação.'}
 finally{if(!locked)setBusy(false)}
}

let checking=false;
async function recheck(force=false){if(locked||!jwt||checking||(!force&&(busy||document.hidden||Date.now()-lastCheck<30000)))return;checking=true;try{const r=await request(master?'governance_master':'governance_context');if(r.http!==200||!Array.isArray(r.data?.institutions)||(!master&&!r.data.authorized)){block('Seu acesso à governança não está mais liberado.');return}const before=selected;fillOrgs(r.data.institutions);lastCheck=Date.now();if(force||before!==selected)await load();else if(!master&&selected)await load(false)}catch{block('Não foi possível revalidar sua autorização.')}finally{checking=false}}
$('institution').addEventListener('change',()=>{selected=$('institution').value;void load()});
$('refresh').addEventListener('click',()=>void recheck(true));$('native-refresh').addEventListener('click',async()=>{if(busy||!selected)return;setBusy(true);try{await loadNative()}finally{if(!locked)setBusy(false)}});$('retry').addEventListener('click',()=>location.reload());
$('logout').addEventListener('click',async()=>{block('Encerrando sessão…');try{const result=await auth.signOut();if(result?.error)throw Error('logout');location.replace('../app/login-neon.html?signed_out=1')}catch{$('gate-message').textContent='Não foi possível encerrar a sessão; utilize o Portal.'}});
setInterval(()=>void recheck(),60000);document.addEventListener('visibilitychange',()=>void recheck());window.addEventListener('focus',()=>void recheck());window.addEventListener('pageshow',e=>{if(e.persisted)void recheck(true)});
try{
 const {createAuthClient}=await import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle');auth=createAuthClient(authUrl);const session=await auth.getSession();
 if(!session?.data?.user&&!session?.data?.session?.user)throw Error('login');
 jwt=session?.data?.session?.access_token;
 if(typeof jwt!=='string'||jwt.split('.').length!==3){const r=await fetch(authUrl+'/token',{credentials:'include',cache:'no-store'});const b=r.ok?await r.json():null;jwt=typeof b==='string'?b:b?.token||b?.data?.token||b?.access_token}
 if(typeof jwt!=='string'||jwt.split('.').length!==3)throw Error('login');
 let r=await request('governance_master');
 if(r.http===200)master=true;else if(r.http===403){r=await request('governance_context');if(r.http!==200||r.data?.authorized!==true)throw Error('acesso')}else throw Error('auth');
 if(!Array.isArray(r.data?.institutions))throw Error('invalid');
 fillOrgs(r.data.institutions);lastCheck=Date.now();$('gate').hidden=true;$('workspace').hidden=false;$('role').textContent=master?'Master autorizado':'Administrador institucional autorizado';$('master-link').hidden=!master;$('logout').hidden=false;await load()
}catch{block('Acesso não liberado ou sessão indisponível. Entre pelo Portal AnnA One e confirme sua autorização.')}
