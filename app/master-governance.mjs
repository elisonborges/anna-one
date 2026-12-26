import {institutionDecision,validateInstitutionPayload,moduleStates} from './master-permission-matrix.mjs?v=2.0';
export const PILOT='2a17b944-5d32-426a-b73d-8ae2a870db86';
export const CONTRACTS=Object.freeze({'agenda-correspondence':'Agenda · Correspondência institucional','agenda-display':'Agenda → Display','classroom-display':'Classroom → Display','reception-flow':'Recepção → Flow','reception-display':'Recepção → Display','inventory-service-desk':'Inventory → Service Desk'});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid=v=>typeof v==='string'&&UUID.test(v);
const bool=v=>typeof v==='boolean';
const own=(o,k)=>Object.hasOwn(o,k);
const isDate=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const names={none:'Sem solicitação',activation:'Ativação solicitada',pause:'Pausa solicitada'};
const nativeLabels={not_authorized:'Sem autorização na origem',unavailable:'Fonte indisponível',linked:'Correspondência registrada',unlinked:'Sem correspondência registrada',unit_control:'Controle por unidade no Service Desk'};
export function validateSources(data,id){
 if(!uuid(id)||data?.scope!=='institution'||data.individual_access!==false||!Array.isArray(data.items)||data.limit!==200||data.items.length>data.limit)throw Error('Resposta comercial não confirmada');
 const seen=new Set();
 for(const r of data.items){
  if(!r||r.institution_id!==id||!uuid(r.allocation_id)||!uuid(r.module_id)||typeof r.module_code!=='string'||!r.module_code||seen.has(r.allocation_id)||![r.active,r.eligible,r.manual_enabled,r.institution_enabled].every(bool)||![null,'approve','revoke'].includes(r.last_action)||!['institution','screen'].includes(r.scope_kind))throw Error('Origem comercial inválida ou de outra instituição');
  if(r.scope_kind==='screen'&&(!uuid(r.channel_id)||!uuid(r.screen_id)))throw Error('Origem de tela sem identificação');
  if(r.scope_kind==='institution'&&(r.channel_id!=null||r.screen_id!=null))throw Error('Escopo comercial divergente');
  if(r.active&&(r.last_action!=='approve'||!r.eligible))throw Error('Estado comercial contraditório');
  if(r.last_action!==null&&!isDate(r.decided_at))throw Error('Decisão comercial sem data');
  seen.add(r.allocation_id);
 }
 return {items:data.items,limited:data.items.length===data.limit};
}
export function sourceState(row){
 if(row.active===true)return 'Origem vigente';
 if(row.last_action==='revoke')return 'Origem revogada';
 if(row.eligible===true&&row.last_action===null)return 'Elegível · decisão Master pendente';
 if(row.last_action==='approve')return 'Aprovação registrada · origem não vigente';
 return 'Origem inelegível';
}
export function reconcile(matrix,sources){
 const rows=matrix.modules.map(m=>({module:m,decision:institutionDecision(matrix.institution,m),sources:[],review:[]}));
 const map=new Map(rows.map(x=>[x.module.id,x]));
 const orphan=[];
 for(const s of sources.items){
  const r=map.get(s.module_id);
  if(!r||r.module.code!==s.module_code){orphan.push(s);continue}
  r.sources.push(s);
  if(r.decision.manual!==s.manual_enabled)r.review.push('Origem manual divergente entre consultas');
  if(r.decision.sourceEffective!==s.institution_enabled)r.review.push('Condição de origem divergente entre consultas');
  if(s.active&&s.scope_kind==='institution'&&r.decision.commercial!==true)r.review.push('Origem institucional vigente sem reflexo na matriz');
 }
 for(const r of rows){
  if(r.decision.commercial===true&&!r.sources.some(s=>s.scope_kind==='institution'&&s.active))r.review.push(sources.limited?'Origem comercial fora do recorte ou a conferir':'Condição comercial sem origem institucional vigente confirmada');
  r.review=[...new Set(r.review)];
 }
 return {rows,orphan};
}
export function validateConnect(data,id){
 if(data?.institution?.id!==id||data.native_activation!==false||!Array.isArray(data.rows)||data.rows.length!==Object.keys(CONTRACTS).length)throw Error('Escopo Connect não confirmado');
 const seen=new Set();
 for(const r of data.rows){if(!r||!own(CONTRACTS,r.contract_code)||seen.has(r.contract_code)||!bool(r.allowed)||!own(names,r.request_state)||!Number.isInteger(r.revision)||r.revision<0)throw Error('Contrato Connect inválido ou duplicado');seen.add(r.contract_code)}
 return data.rows;
}
export function validateNative(data,id){
 if(data?.institution?.id!==id||data.source!=='native_controls'||!isDate(data.checked_at)||!Array.isArray(data.rows)||data.rows.length!==Object.keys(CONTRACTS).length)throw Error('Escopo de origem não confirmado');
 const seen=new Set();
 for(const r of data.rows){if(!r||!own(CONTRACTS,r.contract_code)||seen.has(r.contract_code)||(!(own(nativeLabels,r.state)||r.state==='observed'))||(r.state==='observed'&&!bool(r.enabled)))throw Error('Política de origem inválida');seen.add(r.contract_code)}
 return {rows:data.rows,checked_at:data.checked_at};
}
export function nativeState(row){
 if(!row)return 'Não consultada';
 if(row.state!=='observed')return nativeLabels[row.state]||'A conferir';
 const pending=(row.enabled&&row.available===false)||(!row.enabled&&row.can_change===true&&row.can_enable===false);
 return (row.enabled?'Habilitada na origem':'Desativada na origem')+(pending?' · pré-requisito pendente':'');
}
export const connectStatus=r=>r.allowed?'Acompanhamento liberado':'Acompanhamento bloqueado';
const date=v=>isDate(v)?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}).format(new Date(v)):'—';
const yes=v=>v===true?'Sim':v===false?'Não':'A conferir';
const node=(doc,tag,text,cls)=>{const x=doc.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x};
export function mountGovernance({document:doc,host,institutions,read,readConnect,authorize}){
 const n=(tag,t,c)=>node(doc,tag,t,c);
 const select=n('select');select.id='governance-institution';select.setAttribute('aria-label','Instituição para governança');
 const option=(value,name)=>{const o=n('option',name);o.value=value;return o};
 const validInstitutions=new Map(institutions.filter(x=>uuid(x.id)&&typeof x.name==='string').map(x=>[x.id,x]));
 select.append(option('','Selecione a organização'),...Array.from(validInstitutions.values(),x=>option(x.id,x.name+(x.status==='active'?'':' · inativa'))));
 const refresh=n('button','Consultar governança');refresh.type='button';refresh.disabled=true;
 const nativeButton=n('button','Consultar estado real das integrações');nativeButton.type='button';nativeButton.disabled=true;
 const controls=n('div',undefined,'gv-controls');controls.append(select,refresh,nativeButton);
 const status=n('p','Selecione uma organização. A consulta não altera acessos.','master-note');status.setAttribute('role','status');
 const output=n('div',undefined,'gv-output');host.replaceChildren(controls,status,output);
 let seq=0,nativeSeq=0,loaded=null,busy=false;
 function clear(){seq++;nativeSeq++;loaded=null;busy=false;output.replaceChildren();refresh.disabled=!validInstitutions.has(select.value);nativeButton.disabled=true;status.textContent=select.value?'Organização selecionada. Consulte para conferir os dados.':'Selecione uma organização. A consulta não altera acessos.'}
 select.addEventListener('change',clear);
 function card(title){const el=n('article',undefined,'institution-form-card gv-card');el.append(n('h3',title));output.append(el);return el}
 function table(parent,headers,rows){const wrap=n('div',undefined,'gv-scroll'),t=n('table'),thead=n('thead'),tr=n('tr'),tb=n('tbody');for(const h of headers){const th=n('th',h);th.scope='col';tr.append(th)}thead.append(tr);for(const row of rows){const r=n('tr');for(const x of row){const td=n('td');td.textContent=String(x??'—');r.append(td)}tb.append(r)}t.append(thead,tb);wrap.append(t);parent.append(wrap)}
 function link(parent,text,href){const a=n('a',text,'gv-link');a.href=href;parent.append(a)}
 function render(){
  output.replaceChildren();if(!loaded)return;
  const l=loaded;const summary=n('div',undefined,'gv-summary');
  for(const [title,value] of [['Módulos com condição central',l.matrix?l.matrix.modules.filter(m=>institutionDecision(l.matrix.institution,m).state==='eligible').length:'A conferir'],['Origens comerciais vigentes',l.sources?l.sources.items.filter(x=>x.active).length:'A conferir'],['Contratos Connect liberados',l.connect?l.connect.filter(x=>x.allowed).length:'A conferir'],['Solicitações Connect',l.connect?l.connect.filter(x=>x.request_state!=='none').length:'A conferir']]){const box=n('div');box.append(n('span',title),n('strong',String(value)));summary.append(box)}
  output.append(summary);
  const commercial=card('1. Concessões comerciais e manuais');commercial.append(n('p',l.id===PILOT?'Piloto comercial exclusivo AnnA One. A aprovação de origem não é autorização individual.':'Fora do piloto comercial. Consulta somente; nenhuma ativação automática de terceiros.','master-note'));
  if(l.sources){
   commercial.append(n('p',l.sources.limited?'Recorte de até 200 origens; resultado não exaustivo.':l.sources.items.length+' origem(ns) registrada(s) ou elegível(is).','master-note'));
   if(l.sources.items.length)table(commercial,['Módulo / origem','Escopo','Situação','Manual','Última decisão'],l.sources.items.map(r=>[r.module_code+' · '+r.allocation_id,r.scope_kind==='screen'?'Tela '+r.screen_id+' · canal '+r.channel_id:'Instituição',sourceState(r),yes(r.manual_enabled),date(r.decided_at)]));
   else commercial.append(n('p','Nenhuma origem comercial elegível ou com decisão registrada nesta instituição.'));
  }else commercial.append(n('p','Consulta comercial indisponível. Não é possível afirmar que não existam origens.','gv-warning'));
  if(l.matrix&&l.sources){const r=reconcile(l.matrix,l.sources);const review=r.rows.filter(x=>x.review.length);if(review.length||r.orphan.length){commercial.append(n('p','A conferir: '+review.length+' módulo(s) e '+r.orphan.length+' origem(ns) sem correspondência. Não corrigir automaticamente.','gv-warning'));table(commercial,['Módulo','Conferência'],[...review.map(x=>[x.module.name,x.review.join('; ')]),...r.orphan.map(x=>[x.module_code,'Origem sem correspondência exata na matriz'])])}else commercial.append(n('p',l.sources.limited?'Nenhuma divergência no recorte retornado.':'Nenhuma divergência de origem encontrada nas consultas retornadas.','master-note'));}
  else commercial.append(n('p','Conferência cruzada não disponível.','master-note'));
  if(l.matrix)table(commercial,['Módulo','Manual','Comercial','Condição institucional'],l.matrix.modules.filter(m=>m.enabled===true||m.commercial_enabled===true||institutionDecision(l.matrix.institution,m).state==='review').map(m=>{const d=institutionDecision(l.matrix.institution,m);return [m.name,yes(d.manual),yes(d.commercial),moduleStates[d.state]]}));
  else commercial.append(n('p','Matriz central indisponível.','gv-warning'));
  link(commercial,'Abrir matriz central de permissões','#permissoes');link(commercial,'Abrir Business · Ofertas comerciais e licenciamento','./business/#painel');
  const connect=card('2. Contratos de integração (Connect)');connect.append(n('p','Acompanhamento autorizado e política real de origem são independentes. O Connect não ativa o módulo por liberar acompanhamento.','master-note'));
  if(l.connect)table(connect,['Contrato','Acompanhamento','Solicitação','Estado real da origem'],Object.entries(CONTRACTS).map(([code,title])=>{const r=l.connect.find(x=>x.contract_code===code);return [title,connectStatus(r),names[r.request_state]+' · Rev. '+r.revision,l.native?nativeState(l.native.rows.find(x=>x.contract_code===code)):l.nativeError?'Não confirmado':'Não consultado']}));
  else connect.append(n('p','Contratos Connect não confirmados para esta instituição.','gv-warning'));
  if(l.native)connect.append(n('p','Origem consultada em '+date(l.native.checked_at)+'.','master-note'));else if(l.nativeError)connect.append(n('p','Não foi possível confirmar o estado real. Nenhum comando foi enviado.','gv-warning'));
  link(connect,'Abrir governança Connect · decisões e histórico','../connect/governance.html');
  const operational=card('3. Controles próprios dos módulos');
  table(operational,['Módulo','Conferência necessária'],[['Business / Display','Contrato, cobrança confirmada ou cortesia, direito, decisão Master, tela/canal quando aplicável.'],['Analytics','Consentimento e propriedade autorizados; concessão não inicia coleta.'],['Service Desk / Inventory','Vínculo operacional, unidade, perfil e integração liberada; origem manual/comercial não substitui controles locais.'],['Nexus / Agenda / Flow / Recepção / Classroom','Vínculo institucional e autorização própria; integração não libera usuário nem outra organização.']]);
  operational.append(n('p','As ações continuam nos módulos responsáveis; esta central é somente leitura, não substitui a autorização do servidor.','master-note'));
  link(operational,'Abrir catálogo de módulos','#modulos-master');
 }
 async function load(){
  const id=select.value,g=++seq;nativeSeq++;loaded=null;output.replaceChildren();nativeButton.disabled=true;if(!validInstitutions.has(id))return;
  busy=true;refresh.disabled=true;status.textContent='Consultando o escopo Master e as origens da organização…';
  try{
   await authorize();if(g!==seq||select.value!==id)return;
   const path='/v1/admin/institutions/'+encodeURIComponent(id);
   const results=await Promise.allSettled([read(path+'/modules').then(x=>validateInstitutionPayload(x,id)),read(path+'/commercial-sources').then(x=>validateSources(x,id)),readConnect('governance_master',id).then(x=>validateConnect(x,id))]);
   if(g!==seq||select.value!==id)return;
   const value=i=>results[i].status==='fulfilled'?results[i].value:null;
   loaded={id,matrix:value(0),sources:value(1),connect:value(2),native:null,nativeError:false};render();
   nativeButton.disabled=!loaded.connect;status.textContent=validInstitutions.get(id).name+' · '+(results.every(x=>x.status==='fulfilled')?'Consultas centrais confirmadas.':'Consulta parcial; dados não confirmados estão identificados.')+' Nenhuma alteração enviada.';
  }catch{if(g===seq){status.textContent='Acesso Master não confirmado. Nenhum dado apresentado.';loaded=null;output.replaceChildren()}}
  finally{if(g===seq){busy=false;refresh.disabled=!select.value}}
 }
 async function loadNative(){
  if(busy||!loaded?.connect||loaded.id!==select.value)return;
  const id=loaded.id,g=seq,k=++nativeSeq;nativeButton.disabled=true;loaded.native=null;loaded.nativeError=false;render();status.textContent='Consultando controles reais; nenhuma ativação será solicitada…';
  try{await authorize();if(g!==seq||k!==nativeSeq||select.value!==id)return;const data=validateNative(await readConnect('governance_native_master',id),id);if(g!==seq||k!==nativeSeq||select.value!==id)return;loaded.native=data;status.textContent='Estado real consultado. Nenhum comando enviado.'}
  catch{if(g===seq&&k===nativeSeq&&loaded){loaded.nativeError=true;status.textContent='Estado real não confirmado.'}}
  finally{if(g===seq&&k===nativeSeq&&loaded){render();nativeButton.disabled=false}}
 }
 refresh.addEventListener('click',()=>{void load()});nativeButton.addEventListener('click',()=>{void loadNative()});
 return {clear,load,loadNative};
}
