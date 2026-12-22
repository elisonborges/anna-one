// AnnA Classroom: utiliza a identidade do portal, sem cadastro de senha local.
// O backend verifica novamente o JWT e as permissões para cada operação.
const sections={
 inicio:["Visão geral","Turmas","Atribuições docentes","Aulas","Atividades","Correções"],
 atribuicoes:["Atribuições docentes","Turmas e disciplinas"],
 estudantes:["Acesso dos estudantes","Matrículas e contas"],
 "minhas-atividades":["Minhas atividades","Entregas"],
 turmas:["Turmas e alunos","Turmas","Matrículas","Alunos"],
 aulas:["Aulas","Planejamento","Materiais"],
 atividades:["Atividades","Criar atividade","Entregas"],
 correcoes:["Correções","Feedback","Avaliações"],
 configuracoes:["Configurações","Instituição","Perfil"]
};
const gate=document.querySelector("#auth-gate");
const message=document.querySelector("#auth-message");
const link=document.querySelector("#auth-portal-link");
const app=document.querySelector("#classroom-app");
const AUTH_BASE="https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth";
const API_BASE="https://anna-classroom-api.onrender.com";
let activeInstitution=null;
let authorizedInstitutions=[];
const institutionSelect=document.querySelector("#classroom-institution");
let activeRole=null;
let accessToken=null;
let pendingEduplayQuiz=null;
const eduplayOrigins=new Set(["https://eduplay.annaone.com.br","https://elisonborges.github.io"]);
const shareNonce=new URLSearchParams(location.search).get("share_nonce");
if(shareNonce&&/^[a-f0-9]{48}$/.test(shareNonce)){
 window.addEventListener("message",event=>{
  if(!eduplayOrigins.has(event.origin)||event.source!==window.opener||event.data?.type!=="anna-eduplay-share"||event.data?.nonce!==shareNonce)return;
  const quiz=event.data.quiz;
  if(!quiz||typeof quiz!=="object"||typeof quiz.title!=="string"||!Array.isArray(quiz.questions)||quiz.questions.length<1)return;
  if(JSON.stringify(quiz).length>25000)return;
  pendingEduplayQuiz=quiz;
  window.opener.postMessage({type:"anna-classroom-received",nonce:shareNonce},event.origin);
  if(!app.hidden)navigate("atividades");
 });
}

function blocked(text){
 ++renderVersion;accessToken=null;activeInstitution=null;activeRole=null;authorizedInstitutions=[];
 document.querySelector("#module-cards").replaceChildren();
 gate.hidden=false;app.hidden=true;message.textContent=text;link.hidden=false;
}
function show(institution){
 activeInstitution=institution;
 institutionSelect.replaceChildren(...authorizedInstitutions.map(item=>{
  const option=element("option",item.name);option.value=item.id;return option;
 }));
 institutionSelect.value=institution.id;
 activeRole=institution.administrator===true?'institution_admin':institution.student===true?'student':'teacher';
 document.querySelector(".top small").textContent=(activeRole==='teacher'?'Professor · ':activeRole==='student'?'Estudante · ':'Instituição: ')+institution.name;
 document.querySelectorAll('[data-view]').forEach(button=>{
  const view=button.dataset.view;
  button.hidden=activeRole==='student'?!['minhas-atividades','configuracoes'].includes(view):view==='minhas-atividades'||(activeRole==='teacher'&&['turmas','estudantes','correcoes'].includes(view));
 });
 document.querySelector(".notice").hidden=activeRole==='student';
 document.querySelector(".hero .eyebrow").textContent=activeRole==='student'?"Ambiente do estudante":"Gestão escolar";
 if(activeRole==='student')pendingEduplayQuiz=null;
 portalBridge.hidden=true;gate.hidden=true;app.hidden=false;
 if(shareNonce&&pendingEduplayQuiz)navigate("atividades");
 else display(location.hash.slice(1)||"inicio");
}

let renderVersion=0;
function element(tag,text,className){
 const node=document.createElement(tag);
 if(text!==undefined&&text!==null)node.textContent=String(text);
 if(className)node.className=className;
 return node;
}
function navigate(key){
 history.replaceState(null,"","#"+key);
 display(key);
}
function makeCard(title){
 const pane=element("article",null,"card classroom-panel");
 pane.append(element("h2",title));
 return pane;
}
function addStatus(pane,text){
 const node=element("p",text,"panel-feedback");
 node.setAttribute("role","status");
 pane.append(node);
 return node;
}
function makeField(label,name,type="text",maxLength=150){
 const field=element("label",null,"classroom-field");
 field.append(element("span",label));
 const control=document.createElement(type==="textarea"?"textarea":"input");
 control.name=name;control.setAttribute("aria-label",label);
 if(type!=="textarea")control.type=type;
 if(type==="text"||type==="textarea")control.maxLength=maxLength;
 if(type!=="datetime-local")control.required=true;
 field.append(control);
 return field;
}
function makeSelect(label,name,items,placeholder){
 const field=element("label",null,"classroom-field");
 field.append(element("span",label));
 const select=document.createElement("select");
 select.name=name;select.required=true;select.setAttribute("aria-label",label);
 const first=element("option",placeholder);
 first.value="";
 select.append(first);
 for(const item of items){
  const option=element("option",item.label);
  option.value=item.id;
  select.append(option);
 }
 field.append(select);
 return field;
}
function makeForm(pane,fields,buttonText,endpoint,toPayload,refreshView){
 const form=element("form",null,"classroom-data-form");
 for(const field of fields)form.append(field);
 const button=element("button",buttonText,"classroom-action");
 button.type="submit";form.append(button);
 const feedback=element("p","","panel-feedback");
 feedback.setAttribute("role","status");form.append(feedback);
 form.addEventListener("submit",async event=>{
  event.preventDefault();
  const submittedInstitution=activeInstitution?.id;
  const data=Object.fromEntries(new FormData(form).entries());
  button.disabled=true;
  feedback.textContent="Salvando...";
  try{
   await apiRequest(endpoint,{method:"POST",body:JSON.stringify(toPayload(data))});
   if(activeInstitution?.id!==submittedInstitution)return;
   if(endpoint==="/v1/eduplay/share"){
    pendingEduplayQuiz=null;
    if(shareNonce)history.replaceState(null,"","#atividades");
   }
   form.reset();
   navigate(refreshView);
  }catch(error){
   feedback.textContent=error.message;
  }finally{button.disabled=false;}
 });
 pane.append(form);
}
async function apiRequest(path,init={}){
 if(switching||!activeInstitution||!accessToken)throw Error("Sessão institucional não disponível.");
 const requestInstitution=activeInstitution.id,requestToken=accessToken;
 let response;
 try{
  response=await fetch(API_BASE+path,{
   ...init,cache:"no-store",
   headers:{
    "Authorization":"Bearer "+accessToken,
    "X-Institution-Id":activeInstitution.id,
    ...(init.body?{"Content-Type":"application/json"}:{})
   }
  });
 }catch{throw Error("Não foi possível conectar à API do Classroom.");}
 if(!response.ok){
  if(response.status===401){if(activeInstitution?.id===requestInstitution&&accessToken===requestToken)showLogin("Sessão expirada. Entre novamente pelo Portal.");throw Error("Sessão expirada.");}
  if(response.status===403){if(activeRole==='student'&&activeInstitution?.id===requestInstitution&&accessToken===requestToken)showLogin("Acesso do estudante não está mais autorizado. Consulte a instituição.");throw Error("Acesso não autorizado pelo Master.");}
  const payload=await response.json().catch(()=>({}));
  throw Error(payload.error||"Operação não concluída (HTTP "+response.status+").");
 }
 return response.json();
}
function renderList(pane,items,formatter,emptyMessage,rowAction=null){
 const count=element("p",items.length+" registro(s) carregado(s)","panel-count");
 pane.append(count);
 if(!items.length){pane.append(element("p",emptyMessage,"panel-feedback"));return;}
 const controls=element("div",null,"classroom-list-tools");
 const search=element("input");
 search.type="search";search.placeholder="Pesquisar nesta lista...";
 search.setAttribute("aria-label","Pesquisar "+pane.querySelector("h2").textContent.toLowerCase());
 controls.append(search);
 const csv=element("button","Exportar lista (CSV)","classroom-export");
 csv.type="button";
 csv.title="Exportar somente os registros carregados nesta lista";
 controls.append(csv);pane.append(controls);
 const list=element("ul",null,"classroom-record-list");
 pane.append(list);
 const normalized=text=>String(text??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR");
 const entries=items.map(item=>formatter(item));
 const csvCell=value=>{
  let str=String(value??"").replace(/\r|\n/g," ").trim();
  if(/^[=+@-]/.test(str))str="'"+str;
  return '"'+str.replace(/"/g,'""')+'"';
 };
 csv.addEventListener("click",()=>{
  const term=normalized(search.value.trim());
  const selected=entries.filter(entry=>normalized(entry.join(" ")).includes(term));
  const rows=[["Nome","Detalhes"],...selected.map(entry=>[entry[0],entry[1]||""])];
  const content="\uFEFF"+rows.map(row=>row.map(csvCell).join(";")).join("\r\n");
  const url=URL.createObjectURL(new Blob([content],{type:"text/csv;charset=utf-8;"}));
  const filename="anna-classroom-"+pane.querySelector("h2").textContent.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")+".csv";
  const download=element("a");
  download.href=url;download.download=filename;
  document.body.append(download);download.click();download.remove();
  setTimeout(()=>URL.revokeObjectURL(url),0);
 });
 const update=()=>{
  const term=normalized(search.value.trim());
  const matches=entries.filter(entry=>normalized(entry.join(" ")).includes(term));
  list.replaceChildren();
  for(const entry of matches){
   const li=element("li");
   li.append(element("strong",entry[0]));
   if(entry[1])li.append(element("span",entry[1]));
   if(entry[2])renderExternalResourceLink(li,entry[2]);
   if(rowAction)rowAction(li,items[entries.indexOf(entry)]);
   list.append(li);
  }
  count.textContent=matches.length+" de "+items.length+" registro(s) carregado(s)";
  if(!matches.length)list.append(element("li","Nenhum resultado para esta pesquisa.","panel-feedback"));
 };
 search.addEventListener("input",update);update();
}
function renderHome(target){
 if(activeRole!=='teacher'){
 const summary=makeCard("Resumo institucional");
 const feedback=addStatus(summary,"Consultando indicadores...");
 target.append(summary);
 const stamp=renderVersion;
 apiRequest("/v1/overview")
  .then(({stats})=>{
   if(stamp!==renderVersion)return;
   feedback.textContent="";
   const labels=[["classes","Turmas"],["students","Alunos"],["enrollments","Matrículas"],["lessons","Aulas"],["assignments","Atividades"]];
   const metrics=element("div",null,"classroom-stat-grid");
   for(const [id,label] of labels){
    const metric=element("div",null,"classroom-metric");
    metric.append(element("strong",stats?.[id]??"—"));
    metric.append(element("span",label));
    metrics.append(metric);
   }
   summary.append(metrics);
  }).catch(error=>{if(stamp===renderVersion)feedback.textContent=error.message;});
 }
 for(const item of [
  ["Turmas e alunos","Cadastre turmas, alunos e vincule matrículas.","turmas"],
  ["Atribuições docentes","Vínculos de professores, turmas e disciplinas.","atribuicoes"],
  ["Acesso dos estudantes","Vincule contas do Portal às matrículas.","estudantes"],
  ["Aulas","Planeje aulas vinculadas às turmas.","aulas"],
  ["Atividades","Crie atividades para suas aulas.","atividades"],
  ["Correções","Avaliações e devolutivas em implantação.","correcoes"]
 ]){
  if(activeRole==='teacher'&&['turmas','estudantes','correcoes'].includes(item[2]))continue;
  const card=makeCard(item[0]);
  card.append(element("p",item[1]));
  const action=element("button","Abrir área","classroom-link-button");
  action.type="button";
  action.addEventListener("click",()=>navigate(item[2]));
  card.append(action);
  target.append(card);
 }
}
async function renderWorkspace(key,target,version){
 const status=makeCard("Dados da instituição");
 const message=addStatus(status,"Consultando registros autorizados...");
 target.append(status);
 try{
  const needs=key==="turmas"?["classes","students","enrollments"]:key==="atribuicoes"?(activeRole==="teacher"?["teaching-assignments"]:["classes","teacher-directory","teaching-assignments","teaching-assignments/history"]):key==="estudantes"?["students","enrollments","student-directory","student-accounts","student-accounts/history"]:key==="minhas-atividades"?["student/activities"]:key==="aulas"?["classes","lessons","teaching-assignments"]:key==="atividades"?["lessons","assignments"]:["submissions"];
  const result=await Promise.all(needs.map(name=>apiRequest("/v1/"+name)));
  if(version!==renderVersion)return;
  status.remove();
  const byName=Object.fromEntries(needs.map((name,i)=>[name,Array.isArray(result[i].items)?result[i].items:[]]));
  if(key==="turmas")renderTurmas(target,byName);
  if(key==="atribuicoes")renderTeacherAssignments(target,byName);
  if(key==="estudantes")renderStudentAccounts(target,byName);
  if(key==="minhas-atividades")renderStudentActivities(target,byName["student/activities"]);
  if(key==="aulas")renderAulas(target,byName);
  if(key==="atividades")renderAtividades(target,byName);
  if(key==="correcoes")renderCorrecoes(target,byName);
 }catch(error){
  if(version===renderVersion)message.textContent=error.message;
 }
}
function renderTurmas(target,{classes,students,enrollments}){
 const classForm=makeCard("Nova turma");
 makeForm(classForm,[makeField("Nome da turma","name","text",120),makeField("Ano letivo","school_year","number")],"Cadastrar turma","/v1/classes",data=>({name:data.name,school_year:Number(data.school_year)}),"turmas");
 const year=classForm.querySelector('[name="school_year"]');
 year.min="2020";year.max="2200";year.value=String(new Date().getFullYear());
 target.append(classForm);

 const studentForm=makeCard("Novo aluno");
 makeForm(studentForm,[makeField("Nome do aluno","display_name","text",150)],"Cadastrar aluno","/v1/students",data=>({display_name:data.display_name}),"turmas");
 target.append(studentForm);

 const enrollmentForm=makeCard("Nova matrícula");
 if(!classes.length||!students.length){
  addStatus(enrollmentForm,"Cadastre pelo menos uma turma e um aluno para realizar matrículas.");
 }else{
  makeForm(enrollmentForm,[
   makeSelect("Turma","class_id",classes.map(x=>({id:x.id,label:x.name+" · "+x.school_year})),"Selecione uma turma"),
   makeSelect("Aluno","student_id",students.map(x=>({id:x.id,label:x.display_name})),"Selecione um aluno")
  ],"Matricular aluno","/v1/enrollments",data=>data,"turmas");
 }
 target.append(enrollmentForm);

 const classList=makeCard("Turmas cadastradas");
 renderList(classList,classes,x=>[x.name,"Ano letivo: "+x.school_year],"Nenhuma turma cadastrada.");
 target.append(classList);

 const studentList=makeCard("Alunos cadastrados");
 renderList(studentList,students,x=>[x.display_name,"Cadastro institucional"],"Nenhum aluno cadastrado.");
 target.append(studentList);

 const enrollmentList=makeCard("Matrículas");
 renderList(enrollmentList,enrollments,x=>[x.student_name,x.class_name+" · "+x.school_year],"Nenhuma matrícula realizada.");
 target.append(enrollmentList);
}
function confirmationField(labelText){
 const label=element("label",null,"classroom-confirm");
 const control=element("input");control.type="checkbox";control.name="confirmed";control.required=true;
 label.append(control,element("span",labelText));return label;
}
function renderStudentAccounts(target,data){
 const accounts=data["student-accounts"]||[],directory=data["student-directory"]||[],students=data.students||[],enrollments=data.enrollments||[];
 const enrolled=new Set(enrollments.map(e=>e.student_id));
 const canLinkStudents=students.filter(s=>enrolled.has(s.id)&&!accounts.some(a=>a.active&&a.student_id===s.id));
 const canLinkAccounts=directory.filter(u=>!accounts.some(a=>a.active&&a.user_id===u.id));
 const form=makeCard("Vincular conta do estudante");
 form.append(element("p","Cadastre a conta de acesso restrito no Portal AnnA One (perfil operacional Técnico no cadastro atual) e libere individualmente apenas os módulos necessários. Aqui o perfil Estudante é definido pelo vínculo com a matrícula, não pelo cargo central."));
 if(!canLinkStudents.length||!canLinkAccounts.length){
  if(!canLinkAccounts.length)addStatus(form,"Nenhuma conta central de acesso restrito autorizada e disponível. Confira as permissões no Portal.");
  if(!canLinkStudents.length){addStatus(form,"Nenhum estudante matriculado disponível para vínculo. Cadastre o aluno e a matrícula primeiro.");const go=element("button","Ir para Turmas","classroom-link-button");go.type="button";go.addEventListener("click",()=>navigate("turmas"));form.append(go);}
 }else{
  makeForm(form,[
   makeSelect("Estudante matriculado","student_id",canLinkStudents.map(x=>({id:x.id,label:x.display_name})),"Selecione estudante"),
   makeSelect("Conta central autorizada","user_id",canLinkAccounts.map(x=>({id:x.id,label:x.display_name+" · "+x.email})),"Selecione a conta"),
   confirmationField("Confirmei que a identidade da conta pertence ao estudante selecionado.")
  ],"Vincular conta","/v1/student-accounts",x=>({student_id:x.student_id,user_id:x.user_id,confirmed:x.confirmed==="on"}),"estudantes");
 }target.append(form);
 const pane=makeCard("Contas vinculadas");
 renderList(pane,accounts,a=>[a.student_name,(a.account_name||"Conta sem autorização vigente")+" · "+(a.active?"Vínculo ativo":"Vínculo revogado")],"Nenhuma conta vinculada.",(row,a)=>{
  const button=element("button",a.active?"Revogar acesso":"Reativar acesso","classroom-refresh");button.type="button";
  const feedback=element("span","");feedback.setAttribute("role","status");row.append(button,feedback);
  button.addEventListener("click",async()=>{
   if(!confirm(a.active?"Revogar acesso sem apagar entregas e histórico?":"Reativar esta conta vinculada?"))return;
   const inst=activeInstitution?.id;button.disabled=true;
   try{await apiRequest("/v1/student-accounts/status",{method:"POST",body:JSON.stringify({id:a.id,active:!a.active})});if(activeInstitution?.id===inst)navigate("estudantes");}
   catch(e){feedback.textContent=e.message;}finally{button.disabled=false;}
  });
 });target.append(pane);
 const history=makeCard("Histórico de acesso dos estudantes");
 const actions={created:"Vinculado",revoked:"Revogado",reactivated:"Reativado"};
 renderList(history,data["student-accounts/history"]||[],x=>[x.student_name,(actions[x.action]||x.action)+" · "+new Date(x.occurred_at).toLocaleString("pt-BR",{timeZone:"America/Fortaleza"})],"Nenhuma alteração registrada.");target.append(history);
}
function renderStudentActivities(target,activities){
 if(!activities.length){const pane=makeCard("Nenhuma atividade disponível");addStatus(pane,"Novas atividades aparecerão quando forem disponibilizadas para sua turma.");target.append(pane);return;}
 for(const a of activities){
  const pane=makeCard(a.title);
  pane.append(element("p",a.class_name+(a.subject?" · "+a.subject:"")+(a.due_at?" · Prazo: "+new Date(a.due_at).toLocaleString("pt-BR",{timeZone:"America/Fortaleza"}):" · Sem prazo definido")));
  if(a.instructions)pane.append(element("p",a.instructions));
  if(a.resource_url)renderExternalResourceLink(pane,a.resource_url);
  if(a.submitted_at){
   addStatus(pane,"Entrega registrada em "+new Date(a.submitted_at).toLocaleString("pt-BR",{timeZone:"America/Fortaleza"})+(a.grade===null||a.grade===undefined?" · Aguardando avaliação":" · Nota: "+a.grade));
   if(a.feedback)pane.append(element("p","Devolutiva: "+a.feedback));
  }else if(!a.can_submit)addStatus(pane,"Prazo encerrado. Consulte o responsável pela atividade.");
  else{
   const questions=Array.isArray(a.questions)?a.questions:null;
   const fields=questions?questions.map((q,i)=>makeSelect((i+1)+". "+q.prompt,"q"+i,q.options.map((v,j)=>({id:String(j),label:v})),"Escolha uma alternativa")):[makeField("Sua resposta","answer","textarea",4000)];
   fields.push(confirmationField("Revisei minha resposta e confirmo a entrega. Não poderá ser sobrescrita."));
   makeForm(pane,fields,"Enviar entrega","/v1/student/submissions",data=>questions?{assignment_id:a.id,quiz_answers:questions.map((_,i)=>Number(data["q"+i]))}:{assignment_id:a.id,answer:data.answer},"minhas-atividades");
  }target.append(pane);
 }
}
function renderTeacherAssignments(target,data){
 const isTeacher=activeRole==="teacher";
 const assignments=data["teaching-assignments"]||[];
 if(!isTeacher){
  const form=makeCard("Vincular professor");
  form.append(element("p","Selecione um professor já cadastrado e autorizado pelo Portal AnnA One. Este módulo não cria identidades."));
  const teachers=data["teacher-directory"]||[],classes=data.classes||[];
  if(!teachers.length||!classes.length){
   if(!teachers.length)addStatus(form,"Nenhum professor autorizado nesta instituição. Libere o acesso pelo Portal.");
   if(!classes.length){
    addStatus(form,"Cadastre uma turma antes de criar o vínculo.");
    const go=element("button","Ir para Turmas","classroom-link-button");go.type="button";go.addEventListener("click",()=>navigate("turmas"));form.append(go);
   }
  }else{
   makeForm(form,[
    makeSelect("Professor","teacher_id",teachers.map(x=>({id:x.id,label:x.display_name+" · "+x.email})),"Selecione professor"),
    makeSelect("Turma","class_id",classes.map(x=>({id:x.id,label:x.name+" · "+x.school_year})),"Selecione turma"),
    makeField("Disciplina","subject","text",100)
   ],"Salvar vínculo","/v1/teaching-assignments",x=>x,"atribuicoes");
  }
  target.append(form);
 }
 const pane=makeCard(isTeacher?"Minhas turmas e disciplinas":"Vínculos docentes");
 addStatus(pane,assignments.length+" vínculo(s) carregado(s)."+(isTeacher?" Aulas e atividades só podem ser acessadas nas suas atribuições.":" Revogar preserva aulas, atividades e histórico; reativar exige autorização central vigente."));
 if(!assignments.length)addStatus(pane,isTeacher?"Nenhuma atribuição ativa. Solicite ao administrador.":"Nenhum vínculo cadastrado.");
 const search=element("input");search.type="search";search.placeholder="Filtrar turma ou disciplina";search.setAttribute("aria-label","Filtrar vínculos");if(assignments.length)pane.append(search);
 const list=element("ul",null,"classroom-record-list classroom-teacher-list");pane.append(list);
 function render(){
  const filter=search.value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  list.replaceChildren();
  for(const a of assignments){
   const label=(a.class_name+" "+a.subject+" "+(a.teacher_name||"")).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
   if(filter&&!label.includes(filter))continue;
   const row=element("li");row.append(element("strong",a.class_name+" · "+a.school_year+" · "+a.subject),element("span",(isTeacher?"Minha atribuição":a.teacher_name||"Professor sem autorização vigente")+" · "+(a.active?"Ativo":"Revogado")));
   if(!isTeacher){
    const button=element("button",a.active?"Revogar vínculo":"Reativar vínculo","classroom-refresh");button.type="button";
    const feedback=element("span","");feedback.setAttribute("role","status");row.append(button,feedback);
    button.addEventListener("click",async()=>{
     if(a.active&&!confirm("Revogar esta atribuição? O histórico e as atividades serão preservados."))return;
     const inst=activeInstitution?.id;button.disabled=true;
     try{await apiRequest("/v1/teaching-assignments/status",{method:"POST",body:JSON.stringify({id:a.id,active:!a.active})});if(activeInstitution?.id===inst)navigate("atribuicoes");}
     catch(e){feedback.textContent=e.message;}finally{button.disabled=false;}
    });
   }list.append(row);
  }
 }
 search.addEventListener("input",render);render();target.append(pane);
 if(!isTeacher){
  const history=makeCard("Histórico dos vínculos");
  const actions={created:"Criação",revoked:"Revogação",reactivated:"Reativação"};
  renderList(history,data["teaching-assignments/history"]||[],x=>[x.class_name+" · "+x.subject,(actions[x.action]||x.action)+" · "+new Date(x.occurred_at).toLocaleString("pt-BR",{timeZone:"America/Fortaleza"})+" · Responsável: "+x.actor_id],"Nenhuma alteração registrada.");target.append(history);
 }
}
function renderAulas(target,{classes,lessons,...extra}){
 const form=makeCard("Planejar aula"),isTeacher=activeRole==="teacher";
 const assignments=(extra["teaching-assignments"]||[]).filter(x=>x.active);
 if((isTeacher&&!assignments.length)||(!isTeacher&&!classes.length)){
  addStatus(form,isTeacher?"Nenhuma atribuição ativa. Solicite ao administrador uma turma e disciplina.":"Cadastre uma turma antes de planejar aulas.");
  const action=element("button",isTeacher?"Minhas atribuições":"Ir para Turmas","classroom-link-button");
  action.addEventListener("click",()=>navigate(isTeacher?"atribuicoes":"turmas"));form.append(action);
 }else{
  // One exact assignment identifier represents the class and subject; general
  // lessons are available only to administrators and preserved as unassigned.
  const choices=assignments.map(x=>({id:x.id,label:x.class_name+" · "+x.school_year+" · "+x.subject+(isTeacher?"":" · "+(x.teacher_name||"Professor"))}));
  if(!isTeacher)choices.push(...classes.map(x=>({id:"class:"+x.id,label:x.name+" · "+x.school_year+" · Aula institucional (sem vínculo)"})));
  makeForm(form,[
   makeSelect("Turma e disciplina","scope_id",choices,"Selecione uma atribuição"),
   makeField("Título da aula","title","text",150),
   makeField("Descrição (opcional)","description","textarea",3000)
  ],"Salvar aula","/v1/lessons",data=>{
   const a=assignments.find(x=>x.id===data.scope_id);
   return {class_id:a?a.class_id:data.scope_id.replace(/^class:/,""),teaching_assignment_id:a?a.id:null,title:data.title,description:data.description};
  },"aulas");
  form.querySelector('[name="description"]').required=false;
 }
 target.append(form);
 const list=makeCard("Aulas planejadas");
 renderList(list,lessons,x=>[x.title,x.class_name+(x.subject?" · "+x.subject:" · Aula institucional")+" · "+(x.description||"Sem descrição")],"Nenhuma aula planejada.");
 target.append(list);
}
function renderExternalResourceLink(row,url){
 try{
  const target=new URL(url);
  const allowed=[
   ["https://labpc.annaone.com.br","/"],
   ["https://elisonborges.github.io","/labpc/"],
   ["https://projetos.annaone.com.br","/"],
   ["https://elisonborges.github.io","/annaone-projetos-escolares/"]
  ];
  if(!allowed.some(([origin,prefix])=>target.origin===origin&&target.pathname.startsWith(prefix)))return;
  const link=element("a","Abrir atividade ↗","classroom-resource-link");
  link.href=target.href;
  link.target="_blank";
  link.rel="noopener noreferrer";
  row.append(link);
 }catch{}
}
function renderAtividades(target,{lessons,assignments}){
 if(pendingEduplayQuiz){
  const quiz=pendingEduplayQuiz;
  const bridge=makeCard("Compartilhar atividade do AnnA EduPlay");
  bridge.classList.add("classroom-eduplay-bridge");
  bridge.append(element("p",quiz.title+" · "+quiz.questions.length+" pergunta(s). A cópia ficará vinculada à aula selecionada."));
  if(!lessons.length){
   addStatus(bridge,"Crie uma aula antes de compartilhar o quiz.");
   const go=element("button","Planejar aula","classroom-link-button");
   go.addEventListener("click",()=>navigate("aulas"));bridge.append(go);
  }else{
   makeForm(bridge,[
    makeSelect("Aula de destino","lesson_id",lessons.map(x=>({id:x.id,label:x.title+" · "+x.class_name})),"Selecione uma aula"),
    makeField("Orientações (opcional)","instructions","textarea",3000),
    makeField("Prazo (opcional)","due_at","datetime-local")
   ],"Publicar quiz nesta aula","/v1/eduplay/share",data=>({
    lesson_id:data.lesson_id,
    quiz,
    instructions:data.instructions,
    due_at:data.due_at?new Date(data.due_at).toISOString():null
   }),"atividades");
   bridge.querySelector('[name="instructions"]').required=false;
  }
  target.append(bridge);
 }
 if(lessons.length){
  const external=makeCard("Vincular atividade de outro módulo");
  external.append(element("p","Compartilhe um link oficial do Central LabPC ou Projetos Escolares com uma aula da instituição."));
  const sourceField=makeSelect("Módulo de origem","source",[
   {id:"labpc",label:"Central LabPC"},
   {id:"projetos-escolares",label:"Projetos Escolares"}
  ],"Selecione o módulo");
  const urlField=makeField("Link oficial da atividade","url","url");
  urlField.querySelector("input").maxLength=1024;
  makeForm(external,[
   sourceField,
   makeSelect("Aula de destino","lesson_id",lessons.map(x=>({id:x.id,label:x.title+" · "+x.class_name})),"Selecione uma aula"),
   makeField("Título da atividade","title","text",150),
   urlField,
   makeField("Orientações (opcional)","instructions","textarea",3000),
   makeField("Prazo (opcional)","due_at","datetime-local")
  ],"Vincular atividade","/v1/resources/share",data=>({
   source:data.source,lesson_id:data.lesson_id,title:data.title,url:data.url,
   instructions:data.instructions,
   due_at:data.due_at?new Date(data.due_at).toISOString():null
  }),"atividades");
  external.querySelector('[name="instructions"]').required=false;
  target.append(external);
 }
 const form=makeCard("Criar atividade");
 if(!lessons.length){
  addStatus(form,"Planeje uma aula antes de criar atividades.");
  const action=element("button","Ir para Aulas","classroom-link-button");
  action.addEventListener("click",()=>navigate("aulas"));
  form.append(action);
 }else{
  makeForm(form,[
   makeSelect("Aula","lesson_id",lessons.map(x=>({id:x.id,label:x.title+" · "+x.class_name})),"Selecione uma aula"),
   makeField("Título","title","text",150),
   makeField("Instruções (opcional)","instructions","textarea",5000),
   makeField("Prazo (opcional)","due_at","datetime-local")
  ],"Salvar atividade","/v1/assignments",data=>({
   lesson_id:data.lesson_id,title:data.title,instructions:data.instructions,
   due_at:data.due_at?new Date(data.due_at).toISOString():null
  }),"atividades");
  form.querySelector('[name="instructions"]').required=false;
 }
 target.append(form);
 const list=makeCard("Atividades cadastradas");
 renderList(list,assignments,x=>[
  x.title,
  (x.from_eduplay?"AnnA EduPlay · ":x.resource_source==="labpc"?"Central LabPC · ":x.resource_source==="projetos-escolares"?"Projetos Escolares · ":"")+x.lesson_title+(x.due_at?" · Prazo: "+new Date(x.due_at).toLocaleDateString("pt-BR",{timeZone:"America/Fortaleza"}):"")+" · "+(x.student_visible?"Disponível aos estudantes":"Rascunho / não disponibilizada"),
  x.resource_url||null
 ],"Nenhuma atividade cadastrada.",activeRole==="institution_admin"?(row,a)=>{
  const button=element("button",a.student_visible?"Retirar dos estudantes":"Disponibilizar aos estudantes","classroom-refresh");button.type="button";
  const feedback=element("span","");feedback.setAttribute("role","status");row.append(button,feedback);
  button.addEventListener("click",async()=>{
   if(!confirm(a.student_visible?"Retirar esta atividade? As entregas já recebidas serão preservadas.":"Disponibilizar esta atividade somente aos estudantes matriculados e vinculados à turma?"))return;
   const institution=activeInstitution?.id;button.disabled=true;
   try{await apiRequest("/v1/assignments/visibility",{method:"POST",body:JSON.stringify({assignment_id:a.id,visible:!a.student_visible,confirmed:true})});if(activeInstitution?.id===institution)navigate("atividades");}
   catch(e){feedback.textContent=e.message;}finally{button.disabled=false;}
  });
 }:null);
 target.append(list);
}
function renderCorrecoes(target,{submissions}){
 const notice=makeCard("Entregas e avaliações");
 addStatus(notice,"Consulta de entregas por instituição. As entregas dos estudantes são registradas; edição de notas e devolutivas será implementada na próxima etapa.");
 target.append(notice);
 const pane=makeCard("Entregas recebidas");
 renderList(pane,submissions,x=>[
  x.student_name+" · "+x.assignment_title,
  (x.grade===null||x.grade===undefined?"Aguardando avaliação":"Nota: "+x.grade)+(x.feedback?" · Devolutiva: "+x.feedback:"")
 ],"Nenhuma entrega registrada.");
 target.append(pane);
}
function display(key){
 let view=sections[key]?key:"inicio";
 if(activeRole==='student'&&!['minhas-atividades','configuracoes'].includes(view))view='minhas-atividades';
 if(activeRole!=='student'&&view==='minhas-atividades')view='inicio';
 if(activeRole==='teacher'&&['turmas','estudantes','correcoes'].includes(view))view='aulas';
 const d=sections[view];
 const version=++renderVersion;
 document.querySelector("#page-title").textContent=d[0];
 document.querySelector("#page-description").textContent="Ambiente de ensino da AnnA One";
 document.querySelector("#section-title").textContent=view==="inicio"?"Áreas do módulo":view==="turmas"?"Gestão de turmas, alunos e matrículas":view==="atribuicoes"?"Turmas, disciplinas e histórico":view==="estudantes"?"Contas, matrículas e histórico":view==="minhas-atividades"?"Atividades publicadas para suas turmas":view==="aulas"?"Planejamento de aulas":view==="atividades"?"Atividades pedagógicas":"Áreas do módulo";
 const target=document.querySelector("#module-cards");target.replaceChildren();
 if(["inicio","turmas","atribuicoes","estudantes","minhas-atividades","aulas","atividades","correcoes"].includes(view)){
  const toolbar=element("div",null,"classroom-view-actions");
  const refresh=element("button","Atualizar dados","classroom-refresh");
  refresh.type="button";
  refresh.addEventListener("click",()=>display(view));
  toolbar.append(refresh);
  target.append(toolbar);
 }
 if(view==="inicio")renderHome(target);
 else if(["turmas","atribuicoes","estudantes","minhas-atividades","aulas","atividades","correcoes"].includes(view))renderWorkspace(view,target,version);
 else{
  const pane=makeCard("Instituição e perfil");
  addStatus(pane,"Instituição: "+(activeInstitution?.name||"não identificada")+". Acesso controlado pelo Master AnnA One.");
  target.append(pane);
 }
 document.querySelectorAll("[data-view]").forEach(button=>{
  if(button.dataset.view===view)button.setAttribute("aria-current","page");
  else button.removeAttribute("aria-current");
 });
}
document.querySelectorAll("[data-view]").forEach(button=>button.addEventListener("click",()=>navigate(button.dataset.view)));
window.addEventListener("hashchange",()=>{if(!app.hidden)display(location.hash.slice(1)||"inicio");});

let authClient=null;
let switching=false;
const legacyWorker=location.origin==="https://anna-classroom.elisonborg.workers.dev";
const portalBridge=document.querySelector("#classroom-connect");
let bridgeWindow=null,bridgeNonce=null;
function connectPortal(){
 if(!legacyWorker||!shareNonce)return;
 bridgeNonce=Array.from(crypto.getRandomValues(new Uint8Array(24)),v=>v.toString(16).padStart(2,"0")).join("");
 bridgeWindow=window.open("https://annaone.com.br/app/classroom-sessao.html?nonce="+bridgeNonce,"annaClassroomPortal","popup,width=520,height=660");
 if(!bridgeWindow)message.textContent="Permita a janela do Portal para validar a sessão.";
}
portalBridge.addEventListener("click",connectPortal);
window.addEventListener("message",async event=>{
 if(event.origin!=="https://annaone.com.br"||!bridgeWindow||event.source!==bridgeWindow||event.data?.type!=="anna-classroom-session"||event.data?.nonce!==bridgeNonce)return;
 const jwt=event.data.token;bridgeNonce=null;bridgeWindow=null;
 try{await verifyInstitution(jwt);}
 catch(error){showLogin(error.message||"Sessão não autorizada.");}
});
function showLogin(text){
 blocked(text);
 link.textContent="Entrar pelo Portal AnnA One";
 link.href="https://annaone.com.br/app/login-neon.html?next=classroom";
 if(legacyWorker&&shareNonce){link.target="_blank";link.rel="noopener";portalBridge.hidden=false;message.textContent+=" Entre no Portal, volte a esta aba e conecte a sessão para preservar a atividade.";}
}
async function verifyInstitution(jwt,preferredId){
 if(typeof jwt!=="string"||jwt.split(".").length!==3)throw Error("Sessão sem token de acesso válido.");
 let response;
 try{
  response=await fetch(API_BASE+"/v1/access",{headers:{Authorization:"Bearer "+jwt},cache:"no-store"});
 }catch{throw Error("API do Classroom indisponível. Tente novamente.");}
 if(response.status===401)throw Error("Sessão não validada. Entre pelo Portal.");
 if(response.status===403)throw Error("O Master ainda não liberou o Classroom para esta conta.");
 if(!response.ok)throw Error("Não foi possível confirmar a autorização (HTTP "+response.status+").");
 const result=await response.json();
 const scopes=Array.isArray(result?.institutions)?result.institutions.filter(item=>typeof item?.id==="string"&&typeof item?.name==="string"):[];
 if(result?.authorized!==true||!scopes.length)throw Error("Esta conta não possui instituição autorizada.");
 const institution=preferredId?scopes.find(item=>item.id===preferredId):scopes[0];
 if(!institution)throw Error("A instituição selecionada não está mais autorizada.");
 const permissionResponse=await fetch(API_BASE+(institution.student===true&&!institution.administrator?"/v1/student/activities":"/v1/classes"),{
  headers:{"Authorization":"Bearer "+jwt,"X-Institution-Id":institution.id},cache:"no-store"
 });
 if(!permissionResponse.ok)throw Error("Não foi possível confirmar o acesso à instituição (HTTP "+permissionResponse.status+").");
 authorizedInstitutions=scopes;accessToken=jwt;switching=false;
 show(institution);
}
institutionSelect.addEventListener("change",async()=>{
 if(switching||!accessToken)return;
 const chosen=institutionSelect.value,token=accessToken;
 switching=true;institutionSelect.disabled=true;
 ++renderVersion;document.querySelector("#module-cards").replaceChildren();
 try{await verifyInstitution(token,chosen);}
 catch(error){showLogin(error.message||"Não foi possível mudar a instituição.");}
 finally{switching=false;institutionSelect.disabled=false;}
});
document.querySelector("#classroom-retry").addEventListener("click",()=>authenticate());
async function obtainAccessToken(session){
 let jwt=session?.data?.session?.access_token;
 if(typeof jwt!=="string"||jwt.split(".").length!==3){
  const response=await fetch(AUTH_BASE+"/token",{credentials:"include",cache:"no-store"});
  if(response.ok){
   const data=await response.json();
   jwt=typeof data==="string"?data:data?.token||data?.data?.token||data?.access_token;
  }
 }
 return jwt;
}
async function authenticate(){
 try{
  const {createAuthClient}=await import("https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle");
  authClient=createAuthClient(AUTH_BASE);
  const session=await authClient.getSession();
  if(!session?.data?.user&&!session?.data?.session?.user)throw Error("Entre com sua conta no Portal AnnA One.");
  await verifyInstitution(await obtainAccessToken(session));
 }catch(error){showLogin(error?.message||"Entre pelo Portal AnnA One.");}
}
const signoutButton=document.querySelector("#classroom-signout");
signoutButton.addEventListener("click",async()=>{
 if(signoutButton.disabled)return;
 if(legacyWorker&&shareNonce){pendingEduplayQuiz=null;blocked("Sessão local encerrada. Finalize também a sessão no Portal.");location.replace("https://annaone.com.br/app/classroom-sessao.html?mode=logout");return;}
 if(!authClient)return;
 signoutButton.disabled=true;
 try{
  const result=await authClient.signOut();
  if(result?.error)throw Error("Erro ao sair");
  pendingEduplayQuiz=null;
  blocked("Sessão encerrada.");
  location.replace("https://annaone.com.br/app/login-neon.html?next=classroom&signed_out=1");
 }catch{window.alert("Não foi possível encerrar a sessão. Tente novamente.");}
 finally{signoutButton.disabled=false;}
});
blocked("Verificando acesso institucional...");
if(legacyWorker&&!shareNonce)location.replace("https://annaone.com.br/modules/anna-classroom/public/"+location.hash);
else authenticate();
