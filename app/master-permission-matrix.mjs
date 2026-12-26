// Central permission presentation; no client-side claim grants backend access.
const b=v=>typeof v==='boolean'?v:null;
const localStatus={active:'Ativa',suspended:'Suspensa',inactive:'Inativa'};
const roleNames={institution_admin:'Administrador institucional',manager:'Coordenador',teacher:'Professor',technician:'Técnico',student:'Aluno',employee:'Colaborador',consultation:'Consulta'};
export const moduleStates={eligible:'Condição institucional atendida',ungranted:'Sem concessão institucional',suspended:'Instituição inativa',catalog:'Módulo indisponível',parent:'Bloqueio da matriz',review:'A conferir'};
const dedicated=new Set(['service-desk','anna-analytics','anna-display','nexus','anna-flow','agenda','inventario','anna-recepcao','turmas-e-alunos']);
const nonempty=v=>typeof v==='string'&&v.length>0;
export function institutionDecision(institution,module){
 const manual=b(module?.enabled),commercial=b(module?.commercial_enabled),sourceEffective=b(module?.effective_enabled),parent=b(module?.parent_allowed);
 let state='review';
 if(!institution||!module||!nonempty(institution.status)||!nonempty(module.status))state='review';
 else if(institution.status!=='active')state='suspended';
 else if(module.status!=='available')state='catalog';
 else if(parent===false)state='parent';
 else if(parent!==true||sourceEffective===null||manual===null||commercial===null||sourceEffective!==(manual||commercial))state='review';
 else state=sourceEffective?'eligible':'ungranted';
 // Revocation is selective: a manual grant can only be changed when the target and observed source are explicit.
 // The server still owns every write. Catalog/parent may prevent grant, not selective removal of an existing manual origin.
 const canGrant=module?.code!=='service-desk'&&(state==='ungranted'||(state==='eligible'&&manual===false));
 const canRevoke=manual===true&&institution?.status==='active';
 return {manual,commercial,sourceEffective,parent,state,canGrant,canRevoke};
}
export function validateInstitutionPayload(data,id){
 if(data?.institution?.id!==id||!nonempty(data.institution.name)||!nonempty(data.institution.status)||!Array.isArray(data.modules)||!data.modules.length)throw Error('Resposta institucional incompleta ou de outra organização.');
 const ids=new Set(),codes=new Set();
 for(const m of data.modules){if(!m||!nonempty(m.id)||!nonempty(m.code)||!nonempty(m.name)||!nonempty(m.status)||ids.has(m.id)||codes.has(m.code))throw Error('Catálogo institucional inválido ou duplicado.');ids.add(m.id);codes.add(m.code);}
 return data;
}
export function validateIndividualPayload(data,id,email){
 if(data?.institution_id!==id||!data?.user||!nonempty(data.user.id)||!nonempty(data.institution_status)||typeof data.user.email!=='string'||data.user.email.trim().toLowerCase()!==email.trim().toLowerCase()||typeof data.user.active!=='boolean'||!nonempty(data.user.role)||!Array.isArray(data.modules))throw Error('A consulta individual não confirmou login e organização.');
 const ids=new Set();
 for(const m of data.modules){if(!m||!nonempty(m.id)||!nonempty(m.code)||ids.has(m.id)||typeof m.user_enabled!=='boolean'||typeof m.effective!=='boolean'||typeof m.institution_enabled!=='boolean')throw Error('Resposta individual incompleta ou duplicada.');ids.add(m.id);}
 return data;
}
export function individualDecision(inst,module,individual,person){
 const d=institutionDecision(inst,module);let state='review',reason='Consulta individual incompleta';
 if(!person||typeof person.active!=='boolean'||!individual||individual.id!==module.id||individual.code!==module.code)return {state,reason,explicit:null,reported:null};
 const explicit=b(individual.user_enabled),reported=b(individual.effective);
 if(!person.active){state='blocked';reason='Vínculo individual inativo';}
 else if(['suspended','catalog','parent','ungranted'].includes(d.state)){state='blocked';reason=moduleStates[d.state];}
 else if(d.state!=='eligible'||explicit===null||reported===null||individual.institution_enabled!==true){state='review';reason='Condição institucional ou individual não confirmada';}
 else if(explicit!==true){
  if(person.role==='institution_admin'){state='review';reason='Herança legada/registro individual ausente a conferir; não é acesso confirmado';}
  else {state='blocked';reason='Sem concessão individual explícita';}
 }else if(reported!==true){state='review';reason='A consulta individual não confirmou a condição';}
 else if(dedicated.has(module.code)){state='review';reason='Condições centrais registradas; módulo exige conferência operacional própria';}
 else {state='central';reason='Condições centrais atendidas; módulo valida acesso no servidor';}
 return {state,reason,explicit,reported};
}
const str=v=>v===true?'Sim':v===false?'Não':'Não informado';
const stateTone=s=>s==='eligible'||s==='central'?'good':s==='review'?'warn':'blocked';
const label=(doc,tag,value,cls)=>{const n=doc.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n;};
const actionLabel=desired=>desired?'Conceder manual':'Revogar manual';
const normalize=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').trim();
const path=id=>'/v1/admin/institutions/'+encodeURIComponent(id)+'/modules';
export function mountModuleMatrix({document,select,host,status,read,write,confirmChange=window.confirm.bind(window),onSaved=async()=>'',nexusSyncAvailable=false,scopeInputs=[],individualForm=null}){
 let generation=0,loaded=null,person=null,busy=false,userGeneration=0;
 const doc=document,wrapper=label(doc,'div',undefined,'pm-matrix');
 const info=label(doc,'p','Selecione uma instituição para consultar.','master-note');
 const controls=label(doc,'div',undefined,'pm-tools'),search=label(doc,'input'),filter=label(doc,'select'),refresh=label(doc,'button','Atualizar matriz');
 search.type='search';search.placeholder='Buscar módulo ou código';search.setAttribute('aria-label','Buscar módulo na matriz');
 filter.setAttribute('aria-label','Filtrar situação da matriz');for(const [v,t] of [['','Todas as situações'],...Object.entries(moduleStates)]){const opt=label(doc,'option',t);opt.value=v;filter.append(opt);}
 refresh.type='button';refresh.disabled=true;controls.append(search,filter,refresh);
 const rows=label(doc,'div',undefined,'pm-table-wrap');rows.hidden=true;wrapper.append(info,controls,rows);host.replaceChildren(wrapper);
 let lookupForm,userEmail,userStatus,userSubmit;
 if(individualForm){lookupForm=individualForm.form;userEmail=individualForm.email;userStatus=individualForm.status;userSubmit=individualForm.submit;userSubmit.disabled=true;}
 function clearPerson(){userGeneration++;person=null;if(userStatus)userStatus.textContent='Consulte um login da instituição selecionada. Resultado central, não login efetivo.';}
 function lock(value){busy=value;refresh.disabled=value||!select.value;select.disabled=value;for(const input of scopeInputs)input.disabled=value;if(userSubmit)userSubmit.disabled=value||!loaded;}
 function render(){
  rows.replaceChildren();rows.hidden=!loaded;if(!loaded){info.textContent='Selecione uma instituição para consultar.';return;}
  const {institution,modules}=loaded, query=normalize(search.value),list=modules.filter(m=>(!query||normalize(m.name+' '+m.code).includes(query))&&(!filter.value||institutionDecision(institution,m).state===filter.value));
  const counts=modules.reduce((a,m)=>{const s=institutionDecision(institution,m).state;a[s]=(a[s]||0)+1;return a;},{});
  info.textContent=institution.name+' · '+(localStatus[institution.status]||institution.status)+' · '+modules.length+' módulos · '+(counts.eligible||0)+' com condição institucional atendida · '+(counts.review||0)+' a conferir';
  const grid=label(doc,'table'),head=label(doc,'thead'),tr=label(doc,'tr'),tbody=label(doc,'tbody');
  const headers=['Módulo / código','Manual','Comercial','Matriz','Condição institucional',...(person?['Individual','Condição do login']:[]),'Ação manual'];
  for(const h of headers){const th=label(doc,'th',h);th.scope='col';tr.append(th);}head.append(tr);grid.append(head,tbody);
  const personModules=new Map((person?.modules||[]).map(m=>[m.id,m]));
  for(const m of list){
   const d=institutionDecision(institution,m),row=label(doc,'tr');row.dataset.moduleCode=m.code;
   const cell=label(doc,'td');cell.append(label(doc,'strong',m.name),label(doc,'small',m.code,'pm-small'));row.append(cell);
   for(const n of [d.manual,d.commercial,d.parent])row.append(label(doc,'td',str(n)));
   const state=label(doc,'td');state.append(label(doc,'span',moduleStates[d.state],'pm-badge '+stateTone(d.state)));row.append(state);
   if(person){
    const i=individualDecision(institution,m,personModules.get(m.id),person.user),c=label(doc,'td',str(i.explicit)),e=label(doc,'td');e.append(label(doc,'span',i.reason,'pm-badge '+stateTone(i.state)));row.append(c,e);
   }
   const action=label(doc,'td'),button=label(doc,'button',d.manual===true?'Revogar manual':'Conceder manual');button.type='button';button.disabled=busy||!write||(d.manual===true?!d.canRevoke:!d.canGrant);button.className='pm-action';
   button.addEventListener('click',()=>{void change(m,d);});action.append(button);if(m.code==='service-desk')action.append(label(doc,'small','Concessão pelo próprio Service Desk','pm-small'));row.append(action);tbody.append(row);
  }
  rows.append(grid);if(!list.length)rows.append(label(doc,'p','Nenhum módulo encontrado neste filtro.','master-note'));
 }
 async function load({retainPerson=false}={}){
  const id=select.value,g=++generation;if(!retainPerson)clearPerson();loaded=null;render();refresh.disabled=!id||busy;if(userSubmit)userSubmit.disabled=true;
  if(!id){status.textContent='Selecione uma instituição.';return;}
  status.textContent='Consultando matriz da instituição…';
  try{const data=validateInstitutionPayload(await read(path(id)),id);if(g!==generation||select.value!==id)return;loaded=data;status.textContent='Matriz consultada. Concessões manuais e comerciais não equivalem à autorização individual.';render();if(userSubmit)userSubmit.disabled=busy;}
  catch(e){if(g===generation){status.textContent='Não foi possível confirmar a matriz. '+(e instanceof Error?e.message:'Atualize a consulta.')+' Nenhuma alteração foi feita.';loaded=null;render();}}
 }
 async function change(m,observed){
  if(busy||!loaded||!write)return;
  const id=loaded.institution.id,desired=observed.manual!==true;
  if(select.value!==id||!(desired?observed.canGrant:observed.canRevoke))return;
  if(!confirmChange(actionLabel(desired)+' de '+m.name+' em '+loaded.institution.name+'? Apenas a origem manual será alterada. A concessão comercial e os vínculos individuais não são alterados por esta ação.'+(m.code==='nexus'?(nexusSyncAvailable?' Se a organização Nexus estiver vinculada a esta instituição, será conferida a sincronização.':' Confira a sincronização Nexus pelo Catálogo central após esta decisão.'):'')))return;
  lock(true);clearPerson();render();let attempted=false,message='';
  try{
   const current=validateInstitutionPayload(await read(path(id)),id),fresh=current.modules.find(x=>x.id===m.id&&x.code===m.code);
   if(!fresh||select.value!==id)throw Error('A instituição ou o módulo mudou.');
   const d=institutionDecision(current.institution,fresh);
   if(d.manual!==observed.manual||d.state!==observed.state||d.commercial!==observed.commercial||d.parent!==observed.parent||!(desired?d.canGrant:d.canRevoke))throw Error('A condição mudou. Revise a matriz antes de confirmar.');
   attempted=true;const result=await write(path(id),{module_id:m.id,enabled:desired});
   // The read after the write is the definitive UI evidence; no retries on uncertain result.
   const after=validateInstitutionPayload(await read(path(id)),id),item=after.modules.find(x=>x.id===m.id);
   if(!item||item.enabled!==desired||!result)throw Error('Resultado não confirmado.');
   if(select.value===id){loaded=after;message='Origem manual '+(desired?'concedida':'revogada')+' e conferida no servidor.';}
   try{if(m.code==='nexus'){const extra=await onSaved({id,module:m,desired});if(extra)message+=' '+extra;}}catch{message+=' A sincronização Nexus exige conferência separada.';}
  }catch(e){message=attempted?'Operação com resultado não confirmado. Consulte a matriz antes de decidir novamente.':e.message+' Nenhuma alteração enviada.';loaded=null;}
  finally{lock(false);if(select.value===id){if(!loaded){await load();}render();status.textContent=message||'Consulta finalizada.';}}
 }
 if(lookupForm){
  lookupForm.addEventListener('submit',async event=>{
   event.preventDefault();if(busy||!loaded)return;clearPerson();render();const id=loaded.institution.id,email=userEmail.value.trim().toLowerCase(),g=generation,u=++userGeneration;
   if(!email||!userEmail.checkValidity()||select.value!==id){userStatus.textContent='Selecione instituição e informe login válido.';return;}
   userSubmit.disabled=true;userStatus.textContent='Consultando somente o login informado…';
   try{const data=validateIndividualPayload(await read('/v1/admin/user-modules?'+new URLSearchParams({institution_id:id,email})),id,email);if(g!==generation||u!==userGeneration||select.value!==id||userEmail.value.trim().toLowerCase()!==email)return;if(data.institution_status!==loaded.institution.status)throw Error('A instituição mudou durante a consulta.');person=data;userStatus.textContent=(roleNames[data.user.role]||data.user.role)+' · vínculo '+(data.user.active?'ativo':'inativo')+'. Não confirma acesso Master global, sessão ou validação própria do módulo.';render();}
   catch{if(g===generation&&u===userGeneration){userStatus.textContent='Login não confirmado nesta instituição; nenhum acesso foi inferido.';person=null;render();}}
   finally{if(g===generation&&u===userGeneration)userSubmit.disabled=busy||!loaded;}
  });
  userEmail.addEventListener('input',()=>{clearPerson();render();userSubmit.disabled=busy||!loaded;});
 }
 select.addEventListener('change',()=>{if(!busy)void load();});refresh.addEventListener('click',()=>{if(!busy)void load();});search.addEventListener('input',render);filter.addEventListener('change',render);
 return {load,clear:()=>{generation++;clearPerson();loaded=null;render();}};
}
