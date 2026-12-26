// AnnA Master | Central de diagnóstico. Read-only, evidence scoped to the selected institution.
import {institutionDecision,individualDecision,validateInstitutionPayload,validateIndividualPayload,moduleStates} from './master-permission-matrix.mjs?v=2.0';
import {CONTRACTS,validateSources,reconcile,validateConnect,validateNative,nativeState} from './master-governance.mjs?v=4.0';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const str=v=>typeof v==='string'&&v.trim().length>0;
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const unique=(rows,key)=>new Set(rows.map(x=>x[key])).size===rows.length;
const format=v=>new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Fortaleza'}).format(new Date(v));
const sectionLinks={matrix:'#permissoes',commercial:'#governanca-master',connect:'#governanca-master',native:'#governanca-master',catalog:'#modulos-master',people:'./gestao-usuarios.html',individual:'#permissoes',invites:'#usuarios'};
const row=(kind,label,tone,detail,action=kind)=>({kind,label,tone,detail,action});
const required=(ok)=>{if(!ok)throw Error('Resposta incompleta ou fora do escopo')};
export function validateCatalog(data){
 const items=data?.items;
 required(Array.isArray(items)&&items.length>0&&items.every(x=>x&&str(x.id)&&str(x.code)&&str(x.name)&&str(x.status))&&unique(items,'id')&&unique(items,'code'));
 return items;
}
export function summarizePeople(data,id,now=Date.now()){
 required(data?.institution?.id===id&&Array.isArray(data.people)&&Array.isArray(data.pending));
 required(data.people.every(x=>x&&str(x.id)&&typeof x.active==='boolean')&&unique(data.people,'id'));
 required(data.pending.every(x=>x&&str(x.id))&&unique(data.pending,'id'));
 const issued=data.pending.filter(x=>x.invitation_status==='issued');
 return {active:data.people.filter(x=>x.active).length,inactive:data.people.filter(x=>!x.active).length,pending:data.pending.length,expired:issued.filter(x=>date(x.expires_at)&&Date.parse(x.expires_at)<=now).length,unknownExpiry:issued.filter(x=>!date(x.expires_at)).length};
}
export function summarizeAdminInvites(data,id){
 required(Array.isArray(data?.items)&&data.items.every(x=>x&&uuid(x.institution_id)&&str(x.id)&&str(x.status))&&unique(data.items,'id'));
 return data.items.filter(x=>x.institution_id===id&&x.status==='pending').length;
}
export function diagnosticRows({matrix,catalog,people,adminInvites,sources,connect,native,nativeChecked=false}){
 const output=[];
 const add=(...x)=>output.push(row(...x));
 if(!matrix)add('matrix','Matriz de acesso','unknown','A consulta institucional não foi confirmada.');
 else {
  const review=matrix.modules.filter(m=>institutionDecision(matrix.institution,m).state==='review');
  const eligible=matrix.modules.filter(m=>institutionDecision(matrix.institution,m).state==='eligible').length;
  add('matrix','Condição institucional',review.length?'review':'ok',eligible+' de '+matrix.modules.length+' módulos no recorte com condição institucional atendida; não é autorização de login.');
  for(const m of review)add('matrix',m.name,'review','Informações de concessão, origem ou regra da matriz inconsistentes/incompletas.');
  if(matrix.institution.status!=='active')add('matrix','Instituição','info','Instituição não ativa: acessos podem permanecer bloqueados por regra.');
 }
 if(!catalog)add('catalog','Catálogo central','unknown','Catálogo não confirmado; não é possível comparar a cobertura.');
 else if(matrix){
  const byId=new Map(catalog.map(m=>[m.id,m])),byInstitution=new Map(matrix.modules.map(m=>[m.id,m]));
  const diffs=[...matrix.modules.filter(m=>{const c=byId.get(m.id);return !c||c.code!==m.code||c.status!==m.status}).map(m=>m.name),...catalog.filter(m=>!byInstitution.has(m.id)).map(m=>m.name)];
  add('catalog','Cobertura do catálogo',diffs.length?'review':'ok',diffs.length?'Diferenças entre as consultas retornadas ('+diffs.length+'): '+[...new Set(diffs)].join(', ')+'. Reconsulte antes de agir.':'Os códigos, identificadores e situações retornados coincidem.');
 }else add('catalog','Cobertura do catálogo','unknown','Matriz indisponível para comparação.');
 if(!people)add('people','Vínculos e solicitações profissionais','unknown','Consulta de usuários não confirmada para a organização.');
 else{
  add('people','Vínculos profissionais','info',people.active+' ativos · '+people.inactive+' inativos no retorno. Vínculo ativo não confirma acesso ao módulo.');
  add('people','Solicitações profissionais',people.pending?'pending':'ok',people.pending+' solicitações pendentes no retorno.');
  if(people.expired)add('people','Convites profissionais vencidos','pending',people.expired+' convite(s) emitido(s) com validade já encerrada. Nenhum reenvio automático.');
  if(people.unknownExpiry)add('people','Validade de convites','unknown',people.unknownExpiry+' convite(s) emitido(s) sem validade confirmada.');
 }
 if(adminInvites===null||adminInvites===undefined)add('invites','Convites administrativos','unknown','Não foi possível confirmar os convites administrativos.');
 else add('invites','Convites administrativos',adminInvites?'pending':'ok',adminInvites+' convite(s) pendente(s) da organização no retorno.');
 if(!sources)add('commercial','Origens comerciais','unknown','Não foi possível conferir as origens na fonte comercial.');
 else{
  if(sources.limited)add('commercial','Recorte comercial','unknown','Limite de 200 origens atingido; ausência no recorte não comprova inexistência.');
  if(matrix){
   const rr=reconcile(matrix,sources);let count=0;
   for(const r of rr.rows)for(const reason of r.review){count++;add('commercial',r.module.name,reason.includes('fora do recorte')?'unknown':'review',reason+'. Reconfirme as fontes; nenhuma alteração automática.')}
   for(const r of rr.orphan){count++;add('commercial',r.module_code,'review','Origem sem correspondência exata na matriz retornada.')}
   if(!count)add('commercial','Conferência comercial','ok','Nenhuma divergência identificada entre as consultas'+(sources.limited?' no recorte retornado.':'.'));
  }else add('commercial','Conferência comercial','unknown','Matriz indisponível para comparação.');
 }
 if(!connect)add('connect','Contratos Connect','unknown','Acompanhamento dos contratos não confirmado.');
 else{
  add('connect','Acompanhamento Connect','info',connect.filter(x=>x.allowed).length+' de '+connect.length+' contratos liberados para acompanhamento. Não ativa as fontes.');
  for(const r of connect)if(r.request_state!=='none')add('connect',CONTRACTS[r.contract_code],'pending',r.request_state==='activation'?'Ativação solicitada, sem prova de execução.':'Pausa solicitada, sem prova de execução.');
 }
 if(!nativeChecked)add('native','Estado real das integrações','unknown','Ainda não consultado. Use a consulta expressa das fontes.');
 else if(!native)add('native','Estado real das integrações','unknown','Não foi possível confirmar as fontes. Nenhum comando enviado.');
 else{
  for(const r of native.rows){
   const tone=r.state==='unavailable'?'unknown':r.state==='unlinked'||(r.state==='observed'&&((r.enabled&&r.available===false)||(!r.enabled&&r.can_change===true&&r.can_enable===false)))?'pending':'info';
   add('native',CONTRACTS[r.contract_code],tone,nativeState(r)+' · '+format(native.checked_at)+'.');
  }
 }
 return output;
}
export function diagnoseIndividual(matrix,individual){
 const map=new Map(individual.modules.map(x=>[x.id,x]));
 return matrix.modules.map(m=>{
  const x=map.get(m.id),d=individualDecision(matrix.institution,m,x,individual.user);
  const contradictory=!!x&&x.code===m.code&&x.effective===true&&(d.state==='blocked'||institutionDecision(matrix.institution,m).state==='review'||x.institution_enabled!==true);
  return row('individual',m.name,contradictory?'review':d.state==='review'?'unknown':d.state==='blocked'?'info':'ok',contradictory?'Condição reportada diverge das condições centrais; reconsulte. Não comprova acesso indevido realizado.':d.reason+'.');
 });
}
const LABEL={review:'A conferir',pending:'Pendente',unknown:'Não confirmado',ok:'Conferido',info:'Informativo'};
const order={review:0,pending:1,unknown:2,ok:3,info:4};
export function mountDiagnosis({document:doc,host,institutions,read,readConnect,authorize,sessionValid=()=>true}){
 const make=(tag,t,cls)=>{const x=doc.createElement(tag);if(t!==undefined)x.textContent=t;if(cls)x.className=cls;return x};
 const opt=(id,title)=>{const x=make('option',title);x.value=id;return x};
 const byId=new Map(institutions.filter(i=>uuid(i?.id)&&str(i.name)).map(i=>[i.id,i]));
 const pick=make('select');pick.id='diagnosis-institution';pick.setAttribute('aria-label','Organização do diagnóstico');pick.append(opt('','Selecione a organização'),...[...byId.values()].map(i=>opt(i.id,i.name)));
 const go=make('button','Consultar diagnóstico');go.type='button';go.disabled=true;
 const nativeButton=make('button','Consultar fontes reais');nativeButton.type='button';nativeButton.disabled=true;
 const tools=make('div',undefined,'dx-controls');tools.append(pick,go,nativeButton);
 const status=make('p','Selecione uma organização. Nenhuma permissão será alterada.','master-note');status.setAttribute('role','status');
 const summary=make('div',undefined,'dx-summary');
 const email=make('input');email.type='email';email.placeholder='E-mail do login';email.autocomplete='off';email.required=true;email.setAttribute('aria-label','Login para conferência individual');
 const userGo=make('button','Conferir login');userGo.type='submit';userGo.disabled=true;
 const userForm=make('form',undefined,'dx-controls');userForm.append(email,userGo);
 const userStatus=make('p','Opcional: consulte um login específico. Nenhum acesso será inferido.','master-note');userStatus.setAttribute('role','status');
 const filter=make('select');filter.id='diagnosis-filter';filter.setAttribute('aria-label','Filtrar achados');filter.append(opt('','Todos os achados'),...Object.entries(LABEL).map(([v,t])=>opt(v,t)));
 const result=make('div',undefined,'dx-results');
 host.replaceChildren(tools,status,summary,userForm,userStatus,filter,result);
 let snapshot=null,userRows=[],seq=0,individualSeq=0,nativeSeq=0,busy=false;
 const orgpath=id=>'/v1/admin/institutions/'+encodeURIComponent(id);
 function current(g,id){return g===seq&&id===pick.value&&sessionValid()}
 function clear(){seq++;individualSeq++;nativeSeq++;snapshot=null;userRows=[];busy=false;email.value='';summary.replaceChildren();result.replaceChildren();go.disabled=!byId.has(pick.value)||!sessionValid();nativeButton.disabled=true;userGo.disabled=true;userStatus.textContent='Opcional: consulte um login específico. Nenhum acesso será inferido.';status.textContent=sessionValid()?(pick.value?'Organização selecionada. Consulte para conferir.':'Selecione uma organização. Nenhuma permissão será alterada.'):'Sessão central indisponível. Reabra pelo Portal.'}
 function render(){
  summary.replaceChildren();result.replaceChildren();if(!snapshot||!sessionValid())return;
  const data=[...diagnosticRows(snapshot),...userRows].sort((a,b)=>order[a.tone]-order[b.tone]);
  for(const [name,tone] of [['A conferir','review'],['Pendências','pending'],['Não confirmados','unknown'],['Conferidos','ok']]){
   const card=make('div',undefined,'dx-count');card.append(make('span',name),make('strong',String(data.filter(r=>r.tone===tone).length)));summary.append(card);
  }
  const selected=data.filter(r=>!filter.value||r.tone===filter.value);
  if(!selected.length){result.append(make('p','Nenhum achado neste filtro.','master-note'));return}
  const div=make('div',undefined,'dx-scroll'),table=make('table'),thead=make('thead'),head=make('tr'),tbody=make('tbody');
  for(const title of ['Conferência','Situação','Evidência / próximo passo']){const th=make('th',title);th.scope='col';head.append(th)}
  thead.append(head);table.append(thead,tbody);
  for(const r of selected){const tr=make('tr'),state=make('td'),detail=make('td');state.append(make('span',LABEL[r.tone],'dx-badge dx-'+r.tone));detail.append(make('p',r.detail));const link=make('a','Abrir área responsável');link.href=sectionLinks[r.action]+(r.action==='people'?'?'+new URLSearchParams({institution_id:snapshot.id}):'');detail.append(link);tr.append(make('td',r.label),state,detail);tbody.append(tr)}
  div.append(table);result.append(div);
 }
 async function load(){
  const id=pick.value,g=++seq;individualSeq++;nativeSeq++;snapshot=null;userRows=[];email.value='';summary.replaceChildren();result.replaceChildren();userGo.disabled=true;nativeButton.disabled=true;go.disabled=true;busy=true;
  if(!byId.has(id)||!sessionValid()){clear();return}
  status.textContent='Consultando fontes da organização selecionada…';
  try{
   await authorize();if(!current(g,id))return;
   const requests=[read(orgpath(id)+'/modules').then(x=>validateInstitutionPayload(x,id)),read('/v1/admin/modules').then(validateCatalog),read('/v1/admin/organization-users?'+new URLSearchParams({institution_id:id})).then(x=>summarizePeople(x,id)),read('/v1/admin/institution-admin-invitations').then(x=>summarizeAdminInvites(x,id)),read(orgpath(id)+'/commercial-sources').then(x=>validateSources(x,id)),readConnect('governance_master',id).then(x=>validateConnect(x,id))];
   const r=await Promise.allSettled(requests);if(!current(g,id))return;await authorize();if(!current(g,id))return;
   const val=i=>r[i].status==='fulfilled'?r[i].value:null;
   snapshot={id,matrix:val(0),catalog:val(1),people:val(2),adminInvites:val(3),sources:val(4),connect:val(5),native:null,nativeChecked:false};
   status.textContent=byId.get(id).name+' · '+format(Date.now())+' · '+r.filter(x=>x.status==='fulfilled').length+'/'+r.length+' consultas centrais confirmadas. Somente leitura.';
   render();nativeButton.disabled=!snapshot.connect;userGo.disabled=!snapshot.matrix;
  }catch{if(current(g,id)){snapshot=null;userRows=[];summary.replaceChildren();result.replaceChildren();status.textContent='Autorização Master não confirmada. Nenhum dado apresentado.'}}
  finally{if(current(g,id)){busy=false;go.disabled=false}}
 }
 async function loadNative(){
  if(busy||!snapshot?.connect||!sessionValid())return;
  const id=snapshot.id,g=seq,k=++nativeSeq;nativeButton.disabled=true;snapshot.nativeChecked=false;snapshot.native=null;render();
  const old=status.textContent;status.textContent='Consultando estado real das fontes, sem comandos…';
  try{await authorize();if(!current(g,id)||k!==nativeSeq)return;const n=validateNative(await readConnect('governance_native_master',id),id);await authorize();if(!current(g,id)||k!==nativeSeq)return;snapshot.native=n;snapshot.nativeChecked=true;status.textContent=old+' Estado real consultado em '+format(n.checked_at)+'.'}
  catch{if(current(g,id)&&k===nativeSeq){try{await authorize();if(!current(g,id)||k!==nativeSeq)return;snapshot.nativeChecked=true;status.textContent=old+' Fontes reais não confirmadas.'}catch{clear();status.textContent='Autorização Master não confirmada. Nenhum dado apresentado.'}}}
  finally{if(current(g,id)&&k===nativeSeq&&snapshot){render();nativeButton.disabled=false}}
 }
 async function loadIndividual(e){
  e.preventDefault();if(busy||!snapshot?.matrix||!sessionValid()||!email.checkValidity())return;
  const id=snapshot.id,g=seq,k=++individualSeq,login=email.value.trim().toLowerCase();userRows=[];render();userGo.disabled=true;userStatus.textContent='Conferindo o login somente nesta organização…';
  try{
   await authorize();if(!current(g,id)||k!==individualSeq)return;
   const data=validateIndividualPayload(await read('/v1/admin/user-modules?'+new URLSearchParams({institution_id:id,email:login})),id,login);
   await authorize();if(!current(g,id)||k!==individualSeq||email.value.trim().toLowerCase()!==login)return;
   required(data.institution_status===snapshot.matrix.institution.status);
   userRows=diagnoseIndividual(snapshot.matrix,data);userStatus.textContent='Condições individuais conferidas no recorte. Não comprovam autenticação nem autorização interna do módulo.';
  }catch{if(current(g,id)&&k===individualSeq){try{await authorize();if(!current(g,id)||k!==individualSeq)return;userRows=[row('individual','Conferência do login','unknown','Login ou escopo não confirmado. Nenhum acesso inferido.')];userStatus.textContent='Conferência individual não confirmada.'}catch{clear();status.textContent='Autorização Master não confirmada. Nenhum dado apresentado.'}}}
  finally{if(current(g,id)&&k===individualSeq&&snapshot){render();userGo.disabled=!snapshot.matrix}}
 }
 pick.addEventListener('change',clear);go.addEventListener('click',()=>void load());nativeButton.addEventListener('click',()=>void loadNative());userForm.addEventListener('submit',e=>void loadIndividual(e));filter.addEventListener('change',render);
 email.addEventListener('input',()=>{individualSeq++;userRows=[];render();userGo.disabled=!snapshot?.matrix||busy;userStatus.textContent='Informe o login e consulte.'});
 doc.addEventListener('anna-master-session-invalidated',clear);
 return {clear,load};
}
