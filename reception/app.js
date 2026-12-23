const $=id=>document.getElementById(id);let profile='',student=null,validCode=null,validationProof=null,validationEpoch=0,auth=null,organization=null,token=null,expired=false;
const apiRoot='https://recepcao.annaone.com.br/api/';
const authBase='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
const JWT=x=>typeof x==='string'&&x.split('.').length===3;
function clearData(){expired=true;token=null;student=null;validCode=null;validationProof=null;validationEpoch++;organization=null;$('dashboard').hidden=true;$('dashboard').replaceChildren();$('user').hidden=true;$('user').textContent='';$('orgLabel').hidden=true;$('organization').replaceChildren();$('portalLogin').hidden=false;$('sessionStatus').textContent='Sessão ou autorização encerrada. Entre pelo Portal.';}
async function getToken(){
 if(expired)throw Error('Sessão encerrada. Entre pelo Portal.');
 if(token){try{const exp=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).exp;if(exp*1000>Date.now()+30000)return token}catch{}}
 const session=await auth.getSession();if(!session?.data?.user&&!session?.data?.session?.user)throw Error('Entre pelo Portal AnnA One');
 let t=session?.data?.session?.access_token;
 if(!JWT(t)){const r=await fetch(authBase+'/token',{credentials:'include',cache:'no-store'});if(r.ok){const d=await r.json();t=typeof d==='string'?d:d.token||d.data?.token||d.access_token}}
 if(!JWT(t))throw Error('Sessão central indisponível');token=t;return t;
}
async function api(path,method='GET',body){
 const t=await getToken(),headers={Authorization:'Bearer '+t};if(organization)headers['X-Organization-Id']=organization;if(body!==undefined)headers['Content-Type']='application/json';
 const r=await fetch(apiRoot+path,{method,headers,cache:'no-store',credentials:'omit',body:body===undefined?undefined:JSON.stringify(body)});
 const x=await r.json();if(r.status===401||r.status===403&&(x.error==='Organização não autorizada'||x.error==='Perfil operacional não autorizado nesta organização')){clearData();throw Error(x.error||'Acesso encerrado')}
 if(!r.ok)throw Error(x.error||'Erro');if(expired)throw Error('Sessão encerrada');return x;
}
function msg(x){$('message').textContent=x}async function safely(fn){try{await fn()}catch(e){msg(e.message)}}function view(v){for(const n of ['resumo','apoio','portaria','historico','usuarios','cadastros','auditoria']){ $(n).hidden=n!==v;const btn=$('btn'+n.charAt(0).toUpperCase()+n.slice(1));if(btn){if(n===v)btn.setAttribute('aria-current','page');else btn.removeAttribute('aria-current')}}if(v==='resumo')loadSummary();if(v==='historico')loadHistory();if(v==='usuarios')loadUsers();if(v==='cadastros')loadCadastros();if(v==='auditoria')loadAudit(0)}function enter(u){profile=u.perfil;$('loginBox').classList.add('session-active');$('dashboard').hidden=false;$('user').textContent=u.nome+' · '+u.perfil;$('user').hidden=false;$('btnApoio').hidden=!['apoio','admin'].includes(profile);$('btnPortaria').hidden=!['portaria','admin'].includes(profile);$('btnHistorico').hidden=!['apoio','recepcao','admin'].includes(profile);$('btnUsuarios').hidden=profile!=='admin';$('btnCadastros').hidden=profile!=='admin';$('btnAuditoria').hidden=profile!=='admin';view('resumo')}function add(parent,tag,text){const n=document.createElement(tag);n.textContent=text;parent.append(n);return n}function reset(parent){parent.replaceChildren()}for(const [id,v] of [['btnResumo','resumo'],['btnApoio','apoio'],['btnPortaria','portaria'],['btnHistorico','historico'],['btnUsuarios','usuarios'],['btnCadastros','cadastros'],['btnAuditoria','auditoria']])$(id).onclick=()=>view(v);$('logout').onclick=()=>safely(async()=>{clearData();try{await auth.signOut()}finally{location.replace('/app/login-neon.html?signed_out=1')}});let lookup=0;
function clearIssue(){student=null;$('issue').hidden=true;$('receipt').hidden=true;$('code').textContent='';}
$('search').oninput=()=>safely(async()=>{const q=$('search').value.trim(),i=++lookup;clearIssue();reset($('results'));if(q.length<2)return;const xs=await api('alunos?q='+encodeURIComponent(q));if(i!==lookup)return;xs.forEach(a=>{const b=add($('results'),'button',a.nome+' · '+(a.turma||''));b.onclick=()=>select(a)})});
async function select(a){const i=++lookup;clearIssue();await safely(async()=>{$('selected').textContent=a.nome;reset($('results'));reset($('responsavel'));const xs=await api('responsaveis/'+a.id);if(i!==lookup)return;student=a;xs.forEach(r=>{const o=add($('responsavel'),'option',r.nome+(r.exige_conferencia?' — conferência necessária':''));o.value=r.id;o.disabled=r.exige_conferencia});$('issue').hidden=!xs.some(x=>!x.exige_conferencia);if($('issue').hidden)msg('Sem responsável autorizado disponível')})}
$('issue').onsubmit=e=>{e.preventDefault();safely(async()=>{if(!student)return;const btn=e.target.querySelector('button');btn.disabled=true;const i=lookup;try{const x=await api('liberacoes','POST',{aluno_id:student.id,responsavel_id:$('responsavel').value,motivo:$('motivo').value,presencial:$('presencial').checked});if(i!==lookup)return;$('code').textContent=x.code;$('receipt').hidden=false;$('issue').hidden=true;$('presencial').checked=false;msg('Código emitido; saída ainda não confirmada')}finally{btn.disabled=false}})};
function clearValidation(){validationEpoch++;validCode=null;validationProof=null;$('detail').hidden=true;$('confirm').hidden=true;$('checked').checked=false;reset($('fields'))}
$('lookupCode').oninput=clearValidation;
$('lookup').onsubmit=e=>{e.preventDefault();clearValidation();const i=validationEpoch,code=$('lookupCode').value.trim().toUpperCase();safely(async()=>{const x=await api('validar','POST',{code});if(i!==validationEpoch)return;if(!x.validavel||typeof x.challenge!=='string')throw Error('Código indisponível');validCode=code;validationProof=x.challenge;for(const [k,v] of Object.entries({Aluno:x.aluno,Turma:x.turma,Responsável:x.responsavel,Validade:new Date(x.expira_em).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})}))add($('fields'),'p',k+': '+(v||'—'));$('detail').hidden=false;$('confirm').hidden=false;msg('Confira presencialmente a identidade. A validação dura até 2 minutos.');setTimeout(()=>{if(i===validationEpoch&&!expired){clearValidation();msg('Validação expirada. Consulte o código novamente.')}},120000)})};
$('confirm').onsubmit=e=>{e.preventDefault();safely(async()=>{if(!validCode||!validationProof)throw Error('Consulte novamente');const btn=e.target.querySelector('button');btn.disabled=true;try{await api('confirmar','POST',{code:validCode,challenge:validationProof,conferido:$('checked').checked});clearValidation();$('lookupCode').value='';msg('Saída registrada com sucesso')}catch(error){clearValidation();throw error}finally{btn.disabled=false}})};
async function loadSummary(){await safely(async()=>{const x=await api('resumo');$('sumPending').textContent=x.pendentes??0;$('sumConfirmed').textContent=x.confirmadas??0;$('sumIssued').textContent=x.emitidas??0;$('sumExpired').textContent=x.expiradas??0;$('summaryTime').textContent='Atualizado às '+new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Fortaleza'});})}$('refreshSummary').onclick=loadSummary;async function loadHistory(){await safely(async()=>{const xs=await api('historico');reset($('history'));xs.forEach(x=>add($('history'),'p',x.aluno+' · '+x.responsavel+' · '+({pendente:'Pendente',confirmada:'Confirmada',cancelada:'Cancelada',expirada:'Expirada',autorizacao_invalidada:'Autorização invalidada'}[x.status_operacional||x.status]||x.status)+' · '+new Date(x.criada_em).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})));if(!xs.length)add($('history'),'p','Nenhum registro')})}$('refresh').onclick=loadHistory;async function loadUsers(){await safely(async()=>{
 const xs=await api('usuarios');reset($('usersList'));
 for(const u of xs){
  const card=document.createElement('div');card.className='user-entry';$('usersList').append(card);
  const title=add(card,'strong',u.nome);title.title=u.id;
  add(card,'small',(u.email_convite||'Conta vinculada pelo AnnA One')+' · '+(u.vinculado?'Vinculado':'Aguardando primeiro acesso')+' · '+(u.ativo?'Ativo':'Inativo'));
  const controls=document.createElement('div');controls.className='user-controls';card.append(controls);
  const role=document.createElement('select');role.setAttribute('aria-label','Perfil de '+u.nome);
  for(const [value,label] of [['recepcao','Recepção'],['apoio','Apoio'],['portaria','Portaria']]){
   const opt=new Option(label,value);role.append(opt);
  }
  role.value=u.perfil;controls.append(role);
  const lab=document.createElement('label'),active=document.createElement('input');active.type='checkbox';active.checked=u.ativo;lab.append(active,document.createTextNode('Ativo'));controls.append(lab);
  const save=add(controls,'button','Salvar');save.type='button';
  save.onclick=()=>safely(async()=>{
   if(!confirm('Confirmar alteração de acesso de '+u.nome+'?'))return;
   save.disabled=true;
   try{await api('usuarios/'+encodeURIComponent(u.id),'PATCH',{perfil:role.value,ativo:active.checked});msg('Permissões atualizadas');await loadUsers()}finally{save.disabled=false}
  });
 }
 if(!xs.length)add($('usersList'),'p','Nenhuma conta vinculada');
})}
$('refreshUsers').onclick=loadUsers;
$('inviteUser').onsubmit=e=>{e.preventDefault();safely(async()=>{
 const form=new FormData(e.target);
 const email=String(form.get('email')||'').trim(),perfil=String(form.get('perfil')||'');
 if(!confirm('Autorizar '+email+' para o perfil '+perfil+'?'))return;
 await api('usuarios','POST',{email,perfil});e.target.reset();msg('Perfil operacional registrado para usuário já autorizado pelo Portal.');await loadUsers()
})};
let cadData=null,editingAuth=null;
const brDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('/'):v||'Sem limite';
function fillCadSelect(id,items,format){const el=$(id),prev=el.value;el.replaceChildren();for(const item of items){const o=document.createElement('option');o.value=item.id;o.textContent=format(item);el.append(o)}if(items.some(x=>x.id===prev))el.value=prev}
function endReview(){editingAuth=null;const f=$('formVinculo');f.reset();f.elements.aluno_id.disabled=false;f.elements.responsavel_id.disabled=false;$('authFormTitle').textContent='Autorização de retirada';$('authSubmit').textContent='Registrar vínculo';$('cancelReview').hidden=true;}
$('cancelReview').onclick=endReview;
function editAuth(a){editingAuth=a;const f=$('formVinculo');for(const k of ['aluno_id','responsavel_id','referencia_documental','valida_de','valida_ate'])f.elements[k].value=a[k]||'';f.elements.exige_conferencia.checked=a.exige_conferencia;f.elements.aluno_id.disabled=true;f.elements.responsavel_id.disabled=true;$('authFormTitle').textContent='Revisar vínculo (requer nova aprovação)';$('authSubmit').textContent='Salvar revisão';$('cancelReview').hidden=false;f.scrollIntoView({block:'nearest'});}
async function loadCadastros(){await safely(async()=>{
 const d=await api('cadastros');cadData=d;fillCadSelect('cadTurma',d.turmas,x=>x.identificacao+' · '+x.ano_letivo+' · '+(x.turno||''));fillCadSelect('cadAluno',d.alunos,x=>x.nome);fillCadSelect('cadResponsavel',d.responsaveis,x=>x.nome);const list=$('cadList');reset(list);
 for(const a of d.autorizacoes){
  const aluno=d.alunos.find(x=>x.id===a.aluno_id),resp=d.responsaveis.find(x=>x.id===a.responsavel_id),row=document.createElement('div');row.className='cad-row';list.append(row);
  const label=document.createElement('div');row.append(label);add(label,'strong',(aluno?.nome||'Aluno registrado')+' · '+(resp?.nome||'Responsável registrado'));add(label,'small',(a.autorizada?'Autorizado':'Não autorizado')+(a.exige_conferencia?' · Conferência adicional':'')+' · '+brDate(a.valida_de)+' a '+brDate(a.valida_ate)+' · Rev. '+a.policy_revision);
  const controls=document.createElement('div');controls.className='auth-controls';row.append(controls);
  const reason=document.createElement('select');reason.setAttribute('aria-label','Motivo da revogação');for(const [v,t] of [['','Motivo da revogação'],['solicitacao_responsavel','Solicitação do responsável'],['alteracao_documental','Alteração documental'],['seguranca','Segurança'],['outro','Outro motivo institucional']])reason.append(new Option(t,v));if(a.autorizada)controls.append(reason);
  const button=add(controls,'button',a.autorizada?'Revogar autorização':'Autorizar retirada');button.type='button';button.onclick=()=>safely(async()=>{const action=a.autorizada?'revoke':'approve';if(action==='revoke'&&!reason.value)throw Error('Selecione o motivo da revogação.');if(!confirm(action==='approve'?'Confirmar autorização após conferir a documentação e validade?':'Revogar autorização? Códigos anteriores ficam inválidos.'))return;button.disabled=true;try{await api('autorizacoes-cadastro','PATCH',{aluno_id:a.aluno_id,responsavel_id:a.responsavel_id,revision:a.policy_revision,action,reason:reason.value});msg('Autorização atualizada');endReview();await loadCadastros()}finally{button.disabled=false}});
  const revise=add(controls,'button','Revisar vínculo');revise.type='button';revise.onclick=()=>editAuth(a);
 }
 if(!d.autorizacoes.length)add(list,'p','Nenhuma autorização registrada');
})}
$('refreshCadastros').onclick=()=>{endReview();loadCadastros()};
for(const [id,endpoint,fields] of [['formTurma','turmas',['identificacao','turno']],['formAluno','alunos-cadastro',['nome','matricula','turma_id']],['formResponsavel','responsaveis-cadastro',['nome','telefone']]]){$(id).onsubmit=e=>{e.preventDefault();safely(async()=>{const f=new FormData(e.target),data=Object.fromEntries(fields.map(k=>[k,String(f.get(k)||'').trim()]));if(id==='formTurma')data.ano_letivo=Number(f.get('ano_letivo'));await api(endpoint,'POST',data);e.target.reset();msg('Cadastro registrado');await loadCadastros()})}}
$('formVinculo').onsubmit=e=>{e.preventDefault();safely(async()=>{const f=e.target,data={aluno_id:f.elements.aluno_id.value,responsavel_id:f.elements.responsavel_id.value,referencia_documental:f.elements.referencia_documental.value.trim(),exige_conferencia:f.elements.exige_conferencia.checked,valida_de:f.elements.valida_de.value||null,valida_ate:f.elements.valida_ate.value||null};if(data.valida_de&&data.valida_ate&&data.valida_de>data.valida_ate)throw Error('Data inicial posterior à final.');if(!confirm(editingAuth?'Revisar vínculo? A autorização ficará bloqueada até nova aprovação.':'Registrar vínculo inicialmente não autorizado, sujeito à conferência documental?'))return;const btn=$('authSubmit');btn.disabled=true;try{if(editingAuth)await api('autorizacoes-cadastro','PATCH',{...data,action:'review',revision:editingAuth.policy_revision});else await api('autorizacoes-cadastro','POST',data);endReview();msg('Vínculo registrado; requer aprovação administrativa.');await loadCadastros()}finally{btn.disabled=false}})};
let auditOffset=0;
const auditNames={turmas:'Turma',alunos:'Aluno',responsaveis:'Responsável',autorizacoes_retirada:'Autorização',usuario_organizacoes:'Perfil operacional'};
const auditReasons={cadastro:'Cadastro',registro_documental:'Registro documental',documentacao_conferida:'Documentação conferida',solicitacao_responsavel:'Solicitação do responsável',alteracao_documental:'Alteração documental',seguranca:'Segurança',outro:'Outro motivo institucional',revisao_documental:'Revisão documental',perfil_operacional:'Perfil operacional'};
async function loadAudit(offset=0){await safely(async()=>{const r=await api('auditoria?offset='+offset);auditOffset=offset;const el=$('auditList');reset(el);for(const a of r.items){const entry=document.createElement('article');entry.className='audit-entry';el.append(entry);add(entry,'strong',(auditNames[a.entity_type]||a.entity_type)+' · '+(a.action==='registro'?'Registro':'Alteração')+' · '+(auditReasons[a.reason]||a.reason));add(entry,'small',a.actor+' · '+new Date(a.occurred_at).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})+' · Ref. '+String(a.entity_id).slice(0,8));if(a.entity_type==='autorizacoes_retirada')add(entry,'small','Revisão '+a.details.revisao+' · '+(a.details.autorizada?'Autorizado':'Não autorizado'));if(a.entity_type==='usuario_organizacoes')add(entry,'small','Perfil: '+a.details.perfil+' · '+(a.details.ativo?'Ativo':'Inativo'));}if(!r.items.length)add(el,'p','Nenhum evento administrativo registrado');$('auditPrev').disabled=offset===0;$('auditNext').disabled=!r.hasMore;})}
$('refreshAudit').onclick=()=>loadAudit(0);$('auditPrev').onclick=()=>loadAudit(Math.max(0,auditOffset-50));$('auditNext').onclick=()=>loadAudit(auditOffset+50);
async function init(){
 if(location.origin!=='https://annaone.com.br'){location.replace('https://annaone.com.br/reception/');return}
 try{
 const {createAuthClient}=await import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle');
 auth=createAuthClient(authBase);await getToken();
 const result=await api('context'),items=result.organizations;if(!Array.isArray(items))throw Error('Resposta institucional inválida');
 const select=$('organization');select.replaceChildren(new Option('Selecione a organização',''));
 for(const o of items){const opt=new Option(o.name+(o.role?' · '+(o.master?'Master':o.role):' · perfil operacional pendente'),o.id);opt.disabled=!o.role;select.append(opt)}
 const allowed=items.filter(x=>x.role),requested=new URLSearchParams(location.search).get('org');
 $('sessionStatus').textContent=allowed.length?'Selecione a organização autorizada.':'Nenhuma organização com perfil operacional liberado. Verifique o Portal ou o administrador.';
 $('orgLabel').hidden=!items.length;select.onchange=()=>{const url=new URL(location.href);if(select.value)url.searchParams.set('org',select.value);else url.searchParams.delete('org');location.replace(url.href)};
 if(requested&&!allowed.some(x=>x.id===requested)){throw Error('Organização não autorizada. Selecione outra.')}
 const chosen=allowed.find(x=>x.id===requested)||(!requested&&allowed.length===1?allowed[0]:null);
 if(chosen){organization=chosen.id;select.value=chosen.id;const r=await api('me');$('sessionStatus').textContent=chosen.name+' · '+(r.user.master?'Master':r.user.perfil);enter(r.user)}
 }catch(e){$('sessionStatus').textContent=e.message||'Não foi possível validar o acesso.';$('portalLogin').hidden=false;}
}
init();
