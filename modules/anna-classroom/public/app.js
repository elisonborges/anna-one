// AnnA Classroom: utiliza a identidade do portal, sem cadastro de senha local.
// O backend verifica novamente o JWT e as permissões para cada operação.
const sections={
 inicio:["Visão geral","Turmas","Atribuições docentes","Aulas","Atividades","Correções"],
 atribuicoes:["Atribuições docentes","Turmas e disciplinas"],
 estudantes:["Acesso dos estudantes","Matrículas e contas"],
 "minhas-atividades":["Minhas atividades","Entregas"],
 "minhas-entregas":["Minhas entregas","Notas e devolutivas"],
 turmas:["Turmas e alunos","Turmas","Matrículas","Alunos"],
 aulas:["Aulas","Planejamento","Materiais"],
 atividades:["Atividades","Criar atividade","Entregas"],
 correcoes:["Correções","Feedback","Avaliações"],
 biblioteca:["Biblioteca","Materiais digitais"],
 telas:["Avisos nas telas","Connect e Display"],
 "meus-materiais":["Meus materiais","Biblioteca da turma"],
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
let selectedReview=null;
let accessToken=null;
let pendingEduplayQuiz=null;
let pendingEduplayResource=null;
const eduplayPaths=new Set(["/interactive-games/","/mission-lab/","/interactive-lessons/","/study-lab/"]);
function safeEduplayLink(value){try{const u=new URL(value);return u.origin==="https://eduplay.annaone.com.br"&&eduplayPaths.has(u.pathname)&&!u.username&&!u.password&&!u.search&&/^#p=[a-f0-9]{64}$/.test(u.hash)?u.href:null;}catch{return null;}}
const eduplayOrigins=new Set(["https://eduplay.annaone.com.br","https://elisonborges.github.io"]);
const shareNonce=new URLSearchParams(location.search).get("share_nonce");
if(shareNonce&&/^[a-f0-9]{48}$/.test(shareNonce)){
 window.addEventListener("message",event=>{
  if(!eduplayOrigins.has(event.origin)||event.source!==window.opener||event.data?.nonce!==shareNonce)return;
  if(event.data?.type==="anna-eduplay-resource"){
   if(event.origin!=="https://eduplay.annaone.com.br")return;
   const url=safeEduplayLink(event.data.url),org=event.data.organizationId;
   if(!url||typeof org!=="string"||!org||org.length>100||activeRole==="student")return;
   pendingEduplayResource={url,organizationId:org};
   window.opener.postMessage({type:"anna-classroom-resource-received",nonce:shareNonce},event.origin);
   if(!app.hidden)navigate("atividades");return;
  }
  if(event.data?.type!=="anna-eduplay-share")return;
  const quiz=event.data.quiz;
  if(!quiz||typeof quiz!=="object"||typeof quiz.title!=="string"||!Array.isArray(quiz.questions)||quiz.questions.length<1)return;
  if(JSON.stringify(quiz).length>25000)return;
  pendingEduplayQuiz=quiz;
  window.opener.postMessage({type:"anna-classroom-received",nonce:shareNonce},event.origin);
  if(!app.hidden)navigate("atividades");
 });
}

function blocked(text){
 ++renderVersion;accessToken=null;activeInstitution=null;activeRole=null;authorizedInstitutions=[];selectedReview=null;
 institutionSelect.replaceChildren();document.querySelector(".top small").textContent="Ambiente pedagógico da AnnA One";
 document.querySelector("#module-cards").replaceChildren();
 gate.hidden=false;app.hidden=true;message.textContent=text;link.hidden=false;
}
const roleFor=institution=>institution.administrator===true?"institution_admin":institution.student===true?"student":"teacher";
function show(institution){
 if(activeInstitution?.id!==institution.id)selectedReview=null;
 activeInstitution=institution;
 institutionSelect.replaceChildren(...authorizedInstitutions.map(item=>{
  const option=element("option",item.name);option.value=item.id;return option;
 }));
 institutionSelect.value=institution.id;
 activeRole=roleFor(institution);
 document.querySelector(".top small").textContent=(activeRole==='teacher'?'Professor · ':activeRole==='student'?'Estudante · ':'Instituição: ')+institution.name;
 document.querySelectorAll('[data-view]').forEach(button=>{
  const view=button.dataset.view;
  button.hidden=activeRole==='student'?!['minhas-atividades','minhas-entregas','meus-materiais','configuracoes'].includes(view):['minhas-atividades','minhas-entregas','meus-materiais'].includes(view)||(activeRole==='teacher'&&['turmas','estudantes','telas'].includes(view));
 });
 document.querySelector(".notice").hidden=activeRole==='student';
 document.querySelector(".hero .eyebrow").textContent=activeRole==='student'?"Ambiente do estudante":"Gestão escolar";
 if(activeRole==='student'){pendingEduplayQuiz=null;pendingEduplayResource=null;}
 portalBridge.hidden=true;gate.hidden=true;app.hidden=false;
 if(shareNonce&&(pendingEduplayQuiz||pendingEduplayResource))navigate("atividades");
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
 control.name=name;control.setAttribute("aria-label",label);if(["date","datetime-local","time"].includes(type))control.lang="pt-BR";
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
   if(endpoint==="/v1/resources/share"&&data.source==="eduplay"){pendingEduplayResource=null;if(shareNonce)history.replaceState(null,"","#atividades");}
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
  if(response.status===403){
   if(activeInstitution?.id===requestInstitution&&accessToken===requestToken){
    if(activeRole==='student')showLogin("Acesso do estudante não está mais autorizado. Consulte a instituição.");
    else{
     // Recheck the actual central scope, not just the failing individual operation.
     const current=()=>activeInstitution?.id===requestInstitution&&accessToken===requestToken&&!switching;
     try{
      const check=await fetch(API_BASE+"/v1/access",{headers:{Authorization:"Bearer "+requestToken},cache:"no-store"});
      if(current()){
       if(!check.ok)showLogin("O acesso institucional não pôde ser confirmado. Entre novamente pelo Portal.");
       else{
        const data=await check.json();const scopes=Array.isArray(data?.institutions)?data.institutions:[];const selected=scopes.find(x=>x.id===requestInstitution);
        if(current()){
         if(data.authorized!==true||!selected)showLogin("O acesso a esta instituição foi revogado. Consulte o Master.");
         else if(roleFor(selected)!==activeRole){authorizedInstitutions=scopes;show(selected);}
        }
       }
      }
     }catch{if(current())showLogin("Não foi possível confirmar a autorização vigente. Entre novamente pelo Portal.");}
    }
   }
   throw Error("Operação não autorizada para este acesso.");
  }
  const payload=await response.json().catch(()=>({}));
  throw Error(payload.error||"Operação não concluída (HTTP "+response.status+").");
 }
 if(activeInstitution?.id!==requestInstitution||accessToken!==requestToken||switching)throw Error("A instituição mudou durante a consulta.");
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
  ["Correções","Rubricas, avaliação e devolutivas com liberação institucional.","correcoes"],
  ["Biblioteca","Materiais digitais por turma e disciplina.","biblioteca"],
  ["Avisos nas telas","Divulgação institucional pelo Connect e Display.","telas"]
 ]){
  if(activeRole==='teacher'&&['turmas','estudantes','telas'].includes(item[2]))continue;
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
  if(key==="telas"){const config=await apiRequest("/v1/display");if(version!==renderVersion)return;status.remove();renderDisplayNotices(target,config,version);return;}
  if(["biblioteca","meus-materiais"].includes(key)){
   const lists=key==="biblioteca"?await Promise.all([apiRequest("/v1/classes"),apiRequest("/v1/teaching-assignments")]):[];
   if(version!==renderVersion)return;status.remove();renderLibrary(target,lists,version);return;
  }
  const needs=key==="turmas"?["classes","students","enrollments"]:key==="atribuicoes"?(activeRole==="teacher"?["teaching-assignments"]:["classes","teacher-directory","teaching-assignments","teaching-assignments/history"]):key==="estudantes"?["students","enrollments","student-directory","student-accounts","student-accounts/history"]:key==="minhas-atividades"?["student/activities"]:key==="minhas-entregas"?["student/receipts"]:key==="aulas"?["classes","lessons","teaching-assignments"]:key==="atividades"?["lessons","assignments"]:["rubrics","evaluations"];
  const result=await Promise.all(needs.map(name=>apiRequest("/v1/"+name)));
  if(version!==renderVersion)return;
  status.remove();
  const byName=Object.fromEntries(needs.map((name,i)=>[name,Array.isArray(result[i].items)?result[i].items:[]]));
  if(key==="turmas")renderTurmas(target,byName);
  if(key==="atribuicoes")renderTeacherAssignments(target,byName);
  if(key==="estudantes")renderStudentAccounts(target,byName);
  if(key==="minhas-atividades")renderStudentActivities(target,byName["student/activities"]);
  if(key==="minhas-entregas")renderStudentReceipts(target,byName["student/receipts"]);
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
  if(a.resource_source==="eduplay")pane.append(element("p","Realize a atividade no EduPlay. Registre sua resposta no Classroom quando solicitado; a pontuação do jogo não é uma nota oficial.", "panel-feedback"));
  if(a.submitted_at){
   addStatus(pane,"Entrega registrada em "+new Date(a.submitted_at).toLocaleString("pt-BR",{timeZone:"America/Fortaleza"})+(a.grade===null||a.grade===undefined?" · Aguardando avaliação":" · Nota: "+Number(a.grade).toLocaleString("pt-BR",{maximumFractionDigits:2})));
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
  if(!safeEduplayLink(target.href)&&!allowed.some(([origin,prefix])=>target.origin===origin&&target.pathname.startsWith(prefix)))return;
  const link=element("a","Abrir atividade ↗","classroom-resource-link");
  link.href=target.href;
  link.target="_blank";
  link.rel="noopener noreferrer";
  row.append(link);
 }catch{}
}
function renderAtividades(target,{lessons,assignments}){
 const eduplay=makeCard("Vincular publicação do EduPlay");
 eduplay.classList.add("classroom-eduplay-bridge");
 eduplay.append(element("p","Jogos, Mission Lab, Interactive Lessons e Study Lab: selecione um link revogável publicado no GameLab. A atividade permanece rascunho até a liberação pelo administrador; o link não envia notas nem dados de estudantes."));
 const pending=pendingEduplayResource,matching=!pending||pending.organizationId===activeInstitution?.id;
 if(pending&&!matching)addStatus(eduplay,"O link recebido pertence a outra organização. Selecione a organização de origem ou descarte a transferência.");
 if(pending){const cancel=element("button","Descartar transferência","classroom-link-button");cancel.type="button";cancel.onclick=()=>{pendingEduplayResource=null;navigate("atividades")};eduplay.append(cancel);}
 function verifyLink(input){
  const verification=element("button","Verificar publicação","classroom-refresh"),status=element("p","","panel-feedback");verification.type="button";status.setAttribute("role","status");
  verification.onclick=async()=>{const institution=activeInstitution?.id;verification.disabled=true;status.textContent="Conferindo...";
   try{const data=await apiRequest("/v1/eduplay/inspect",{method:"POST",body:JSON.stringify({url:input.value})});if(activeInstitution?.id===institution)status.textContent="Publicação autorizada: "+data.resource.title+" · v"+data.resource.version+" · válida até "+new Date(data.resource.expiresAt).toLocaleDateString("pt-BR",{timeZone:"America/Fortaleza"});}
   catch(e){status.textContent=e.message;}finally{verification.disabled=false;}};
  eduplay.append(verification,status);
 }
 if(matching){
  const field=makeField("Link revogável do EduPlay","url","url");const input=field.querySelector("input");input.maxLength=250;if(pending)input.value=pending.url;
  if(!lessons.length){eduplay.append(field);addStatus(eduplay,"Crie uma aula antes de vincular um conteúdo. Você já pode verificar a publicação.");verifyLink(input);}
  else{
   const source=element("input");source.type="hidden";source.name="source";source.value="eduplay";
   makeForm(eduplay,[source,field,makeSelect("Aula de destino","lesson_id",lessons.map(x=>({id:x.id,label:x.title+" · "+x.class_name})),"Selecione uma aula"),makeField("Orientações (opcional)","instructions","textarea",3000),makeField("Prazo (opcional, horário de Brasília)","due_at","datetime-local")],"Vincular rascunho EduPlay","/v1/resources/share",data=>({source:"eduplay",url:data.url,lesson_id:data.lesson_id,instructions:data.instructions,due_at:data.due_at?new Date(data.due_at+"-03:00").toISOString():null}),"atividades");
   eduplay.querySelector('[name="instructions"]').required=false;verifyLink(input);
  }
 }
 target.append(eduplay);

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
    makeField("Prazo (opcional, horário de Brasília)","due_at","datetime-local")
   ],"Publicar quiz nesta aula","/v1/eduplay/share",data=>({
    lesson_id:data.lesson_id,
    quiz,
    instructions:data.instructions,
    due_at:data.due_at?new Date(data.due_at+"-03:00").toISOString():null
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
   makeField("Prazo (opcional, horário de Brasília)","due_at","datetime-local")
  ],"Vincular atividade","/v1/resources/share",data=>({
   source:data.source,lesson_id:data.lesson_id,title:data.title,url:data.url,
   instructions:data.instructions,
   due_at:data.due_at?new Date(data.due_at+"-03:00").toISOString():null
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
   makeField("Prazo (opcional, horário de Brasília)","due_at","datetime-local")
  ],"Salvar atividade","/v1/assignments",data=>({
   lesson_id:data.lesson_id,title:data.title,instructions:data.instructions,
   due_at:data.due_at?new Date(data.due_at+"-03:00").toISOString():null
  }),"atividades");
  form.querySelector('[name="instructions"]').required=false;
 }
 target.append(form);
 const list=makeCard("Atividades cadastradas");
 renderList(list,assignments,x=>[
  x.title,
  (x.from_eduplay||x.resource_source==="eduplay"?"AnnA EduPlay · ":x.resource_source==="labpc"?"Central LabPC · ":x.resource_source==="projetos-escolares"?"Projetos Escolares · ":"")+x.lesson_title+(x.due_at?" · Prazo: "+new Date(x.due_at).toLocaleString("pt-BR",{timeZone:"America/Fortaleza",dateStyle:"short",timeStyle:"short"}):"")+" · "+(x.student_visible?"Disponível aos estudantes":"Rascunho / não disponibilizada"),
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
function renderStudentReceipts(target,items){
 const pane=makeCard("Histórico das minhas entregas");pane.classList.add("classroom-receipts");
 addStatus(pane,"Aqui aparecem seus recibos e somente as notas e devolutivas já liberadas. Se uma atividade foi retirada, o recibo permanece.");
 if(!items?.length)addStatus(pane,"Nenhuma entrega registrada.");
 const list=element("ul",null,"classroom-record-list");
 for(const item of items||[]){
  const row=element("li");row.append(element("strong",item.title),element("span","Entregue em "+new Date(item.submitted_at).toLocaleString("pt-BR",{timeZone:"America/Fortaleza"})));
  row.append(element("span",item.grade===null||item.grade===undefined?"Aguardando avaliação liberada":"Nota: "+Number(item.grade).toLocaleString("pt-BR",{maximumFractionDigits:2})+" / 100"));
  if(item.feedback)row.append(element("p",item.feedback));list.append(row);
 }
 pane.append(list);target.append(pane);
}
const reviewLabels={unreviewed:"Aguardando correção",draft:"Rascunho",pending_release:"Aguardando liberação",released:"Liberada"};
function renderCorrecoes(target,{rubrics,evaluations}){
 const intro=makeCard("Avaliação e devolutiva");
 addStatus(intro,"Defina critérios com total de 100 pontos. Corrija somente entregas autorizadas. O estudante recebe a nota e devolutiva apenas após liberação institucional. Uma revisão reaberta mantém a nota oficial anterior até nova aprovação.");
 target.append(intro);
 const rubricPane=makeCard("Critérios por atividade");
 if(!rubrics.length)addStatus(rubricPane,"Nenhuma atividade disponível para configurar critérios.");
 else{
  const options=makeSelect("Atividade","assignment_id",rubrics.map(x=>({id:x.assignment_id,label:x.title+" · "+x.lesson_title})),"Selecione atividade");
  const text=makeField("Critério | pontos (uma linha por critério)","criteria_text","textarea",1500);
  makeForm(rubricPane,[options,text],"Salvar critérios","/v1/rubrics",data=>{
   const criteria=data.criteria_text.trim().split(/\r?\n/).filter(Boolean).map(line=>{
    const parts=line.split("|");if(parts.length!==2||!parts[0].trim()||!/^[0-9]+$/.test(parts[1].trim()))throw Error("Use uma linha por critério no formato Nome | pontos.");
    return {label:parts[0].trim(),max_points:Number(parts[1].trim())};
   });
   if(criteria.length<1||criteria.length>10||criteria.reduce((n,c)=>n+c.max_points,0)!==100)throw Error("Use de 1 a 10 critérios, somando exatamente 100 pontos.");
   return {assignment_id:data.assignment_id,criteria};
  },"correcoes");
  const select=options.querySelector("select"),area=text.querySelector("textarea"),button=rubricPane.querySelector('button[type="submit"]');
  const hint=addStatus(rubricPane,"Selecione uma atividade. Exemplo: Conteúdo | 60, Organização | 40 (em linhas separadas).");
  const fill=()=>{
   const r=rubrics.find(x=>x.assignment_id===select.value);area.value=r?r.criteria.map(c=>c.label+" | "+c.max_points).join("\n"):"";
   button.disabled=!r||r.locked;area.disabled=!r||r.locked;hint.textContent=r?.locked?"Critérios bloqueados: já existe uma correção iniciada.":"Some 100 pontos. A rubrica padrão é Desempenho na atividade | 100.";
  };select.addEventListener("change",fill);fill();
 }target.append(rubricPane);
 const queue=makeCard("Entregas para avaliação");addStatus(queue,evaluations.length+" entrega(s) carregada(s).");
 if(!evaluations.length){addStatus(queue,"Nenhuma entrega recebida.");target.append(queue);return;}
 const selector=makeSelect("Entrega","submission_id",evaluations.map(x=>({id:x.submission_id,label:x.student_name+" · "+x.assignment_title+" · "+(reviewLabels[x.state]||x.state)})),"Selecione uma entrega");
 queue.append(selector);target.append(queue);
 const detail=makeCard("Corrigir entrega");target.append(detail);
 const select=selector.querySelector("select");
 if(evaluations.some(x=>x.submission_id===selectedReview))select.value=selectedReview;
 const draw=()=>{
  selectedReview=select.value;
  detail.replaceChildren(element("h2","Corrigir entrega"));
  const entry=evaluations.find(x=>x.submission_id===selectedReview);
  if(!entry){addStatus(detail,"Selecione uma entrega para consultar a resposta e avaliar.");return;}
  detail.append(element("p",entry.student_name+" · "+entry.class_name+(entry.subject?" · "+entry.subject:"")+" · "+entry.assignment_title));
  addStatus(detail,(reviewLabels[entry.state]||entry.state)+" · Entregue em "+new Date(entry.submitted_at).toLocaleString("pt-BR",{timeZone:"America/Fortaleza"}));
  if(entry.official_grade!==null&&entry.official_grade!==undefined){addStatus(detail,"Nota oficial vigente: "+entry.official_grade+" / 100");if(entry.official_feedback)detail.append(element("p","Devolutiva oficial: "+entry.official_feedback));}
  if(Array.isArray(entry.quiz_review)){
   const quiz=element("ul",null,"classroom-record-list");
   entry.quiz_review.forEach(q=>{const row=element("li");row.append(element("strong",q.prompt),element("span","Resposta: "+q.selected),element("span","Gabarito: "+q.expected+" · "+(q.correct?"Correta":"Incorreta")));quiz.append(row);});
   detail.append(quiz);addStatus(detail,"Sugestão de nota pelo quiz: "+entry.suggested_grade+" / 100. A nota depende da correção humana.");
  }else detail.append(element("p",entry.answer||"Sem resposta textual registrada.","classroom-answer"));
  let dirty=false;
  const editable=['unreviewed','draft'].includes(entry.state);
  if(editable){
   const fields=entry.criteria.map((criterion,i)=>{
    const field=makeField(criterion.label+" (máx. "+criterion.max_points+")","score"+i,"number");
    const input=field.querySelector("input");input.min="0";input.max=String(criterion.max_points);input.step="0.01";input.value=entry.scores?.[i]??"";return field;
   });
   const feedback=makeField("Devolutiva","feedback","textarea",4000);feedback.querySelector("textarea").value=entry.draft_feedback||"";fields.push(feedback);
   makeForm(detail,fields,"Salvar correção","/v1/evaluations/save",data=>({submission_id:entry.submission_id,expected_version:entry.version,scores:entry.criteria.map((_,i)=>Number(data["score"+i])),feedback:data.feedback}),"correcoes");
   const form=detail.querySelector("form");form.addEventListener("input",()=>dirty=true);
  }else{
   if(entry.draft_grade!==null&&entry.draft_grade!==undefined)addStatus(detail,"Correção registrada: "+entry.draft_grade+" / 100");
   if(entry.draft_feedback)detail.append(element("p",entry.draft_feedback));
  }
  const actions=[];
  if(entry.state==="draft")actions.push({id:"submit",label:"Encaminhar para liberação"});
  if(activeRole==="institution_admin"&&entry.state==="pending_release")actions.push({id:"release",label:"Liberar nota e devolutiva"},{id:"return",label:"Devolver para correção"});
  if(activeRole==="institution_admin"&&entry.state==="released")actions.push({id:"reopen",label:"Reabrir correção"});
  if(actions.length){
   const action=makeSelect("Ação","action",actions,"Selecione ação");
   const reason=makeField("Motivo (obrigatório ao devolver/reabrir)","reason","textarea",1000);reason.querySelector("textarea").required=false;
   makeForm(detail,[action,reason,confirmationField("Confirmo a ação selecionada.")],"Executar ação","/v1/evaluations/action",data=>{
    if(dirty)throw Error("Salve as alterações da correção antes de encaminhar.");
    if(["return","reopen"].includes(data.action)&&!data.reason.trim())throw Error("Informe o motivo.");
    return {submission_id:entry.submission_id,expected_version:entry.version,action:data.action,reason:data.reason,confirmed:data.confirmed==="on"};
   },"correcoes");
   const choice=action.querySelector("select");
   const toggle=()=>{reason.hidden=!["return","reopen"].includes(choice.value);reason.querySelector("textarea").required=!reason.hidden;};
   choice.addEventListener("change",toggle);toggle();
  }
  const history=element("button","Consultar histórico","classroom-refresh");history.type="button";const result=element("div");detail.append(history,result);
  history.addEventListener("click",async()=>{
   history.disabled=true;result.replaceChildren(element("p","Consultando histórico..."));
   const inst=activeInstitution?.id;
   try{const data=await apiRequest("/v1/evaluations/history?submission_id="+encodeURIComponent(entry.submission_id));
    if(activeInstitution?.id!==inst||selectedReview!==entry.submission_id)return;
    result.replaceChildren();
    const labels={saved:"Correção salva",submitted:"Encaminhada",released:"Liberada",returned:"Devolvida",reopened:"Reaberta"};
    if(!data.items?.length){result.append(element("p","Nenhuma alteração registrada."));return;}
    const list=element("ul",null,"classroom-record-list");
    for(const event of data.items){const row=element("li");row.append(element("strong",(labels[event.action]||event.action)+" · v"+event.version),element("span",new Date(event.occurred_at).toLocaleString("pt-BR",{timeZone:"America/Fortaleza"})+" · Nota: "+event.grade));if(event.reason)row.append(element("p","Motivo: "+event.reason));if(event.feedback)row.append(element("p",event.feedback));list.append(row);}
    result.append(list);
   }catch(e){result.replaceChildren(element("p",e.message));}finally{history.disabled=false;}
  });
 };select.addEventListener("change",draw);draw();
}
const materialKinds={text:"Texto",link:"Link",ebook:"E-book (link)",video:"Vídeo (link)"};
const materialStates={draft:"Rascunho",pending:"Aguardando liberação",published:"Publicado",withdrawn:"Retirado"};
function libraryLink(row,url){
 try{
  const target=new URL(url);if(target.protocol!=="https:"||target.username||target.password)return;
  const link=element("a","Abrir material ↗","classroom-resource-link");
  link.href=target.href;link.target="_blank";link.rel="noopener noreferrer";row.append(link);
 }catch{}
}
function renderLibrary(target,lists,stamp){
 const student=activeRole==="student",admin=activeRole==="institution_admin",institution=activeInstitution.id;
 const current=()=>stamp===renderVersion&&activeInstitution?.id===institution;
 const editor=makeCard("Novo material"),pane=makeCard(student?"Biblioteca da turma":"Catálogo de materiais");
 const assignments=(lists[1]?.items||[]).filter(x=>x.active);
 const choices=assignments.map(x=>({id:x.id,label:x.class_name+" · "+x.school_year+" · "+x.subject+(admin?" · "+(x.teacher_name||"Professor"):"")}));
 if(admin)choices.push(...(lists[0]?.items||[]).map(x=>({id:"class:"+x.id,label:x.name+" · "+x.school_year+" · Material institucional"})));
 const drawEditor=(item=null)=>{
  editor.replaceChildren(element("h2",item?"Editar rascunho":"Novo material"));
  addStatus(editor,"Textos e links HTTPS para materiais autorizados. A liberação e retirada são controladas pela administração; não há envio de arquivos nesta etapa.");
  if(!item&&!choices.length){addStatus(editor,"Cadastre uma turma ou solicite uma atribuição docente.");return;}
  const scope=makeSelect("Turma e disciplina","scope_id",choices,"Selecione uma atribuição");
  const kind=makeSelect("Tipo de material","kind",Object.entries(materialKinds).map(([id,label])=>({id,label})),"Selecione o tipo");
  const title=makeField("Título do material","title","text",150);
  const desc=makeField("Texto ou descrição","description","textarea",5000);
  const url=makeField("Endereço HTTPS","url","url");url.querySelector("input").maxLength=2048;
  makeForm(editor,[...(item?[]:[scope]),kind,title,desc,url],item?"Salvar alterações":"Salvar rascunho","/v1/materials",data=>{
   const a=assignments.find(x=>x.id===data.scope_id);
   return {id:item?.id??null,class_id:item?item.class_id:a?a.class_id:data.scope_id.replace(/^class:/,""),teaching_assignment_id:item?item.teaching_assignment_id:a?.id??null,
    title:data.title,kind:data.kind,description:data.description,url:data.kind==="text"?null:data.url,expected_version:item?.version??0};
  },"biblioteca");
  const form=editor.querySelector("form"),type=form.elements.kind;
  if(item){
   type.value=item.kind;form.elements.title.value=item.title;form.elements.description.value=item.description;form.elements.url.value=item.url||"";
   const cancel=element("button","Cancelar edição","classroom-link-button");cancel.type="button";cancel.addEventListener("click",()=>drawEditor());editor.append(cancel);
  }else type.value="text";
  const update=()=>{const text=type.value==="text";url.hidden=text;form.elements.url.required=!text;form.elements.description.required=text;};
  type.addEventListener("change",update);update();
 };
 if(!student){drawEditor();target.append(editor);}
 const searchForm=element("form",null,"classroom-list-tools");
 const search=element("input");search.type="search";search.maxLength=150;search.placeholder="Título, turma ou disciplina";search.setAttribute("aria-label","Pesquisar materiais");
 const find=element("button","Pesquisar","classroom-action");find.type="submit";searchForm.append(search,find);pane.append(searchForm);
 const result=element("div"),paging=element("div",null,"classroom-list-tools");pane.append(result,paging);target.append(pane);
 let offset=0,sequence=0;
 const load=async(pageOffset=0)=>{
  const request=++sequence;offset=pageOffset;result.replaceChildren(element("p","Consultando materiais...","panel-feedback"));paging.replaceChildren();
  try{
   const response=await apiRequest("/v1/"+(student?"student/materials":"materials")+"?"+new URLSearchParams({q:search.value.trim(),offset:String(offset)}));
   if(!current()||request!==sequence)return;
   result.replaceChildren();const list=element("ul",null,"classroom-record-list");result.append(list);
   if(!response.items.length)list.append(element("li","Nenhum material encontrado.","panel-feedback"));
   for(const m of response.items){
    const row=element("li");row.append(element("strong",m.title),element("span",[m.class_name,m.subject,materialKinds[m.kind],!student?materialStates[m.state]:null].filter(Boolean).join(" · ")));
    if(m.description){const detail=element("details");detail.append(element("summary",m.kind==="text"?"Ler texto":"Ver descrição"),element("p",m.description,"material-text"));row.append(detail);}
    if(m.url)libraryLink(row,m.url);
    if(!student){
     const actions=element("div",null,"classroom-list-tools");row.append(actions);
     function button(label,fn){const btn=element("button",label,"classroom-link-button");btn.type="button";btn.addEventListener("click",()=>fn(btn));actions.append(btn);}
     if(m.state==="draft")button("Editar",()=>{drawEditor(m);editor.scrollIntoView({block:"start"});});
     const transitions=[];
     if(m.state==="draft"&&!admin)transitions.push(["submit","Enviar à administração"]);
     if(admin&&["draft","pending","withdrawn"].includes(m.state))transitions.push(["publish","Publicar"]);
     if(admin&&m.state==="pending")transitions.push(["return","Devolver ao rascunho"]);
     if(admin&&m.state==="published")transitions.push(["withdraw","Retirar"]);
     for(const [action,label] of transitions)button(label,async btn=>{
      if(!current()||!confirm(label+" este material? O histórico será preservado."))return;
      btn.disabled=true;try{await apiRequest("/v1/materials/action",{method:"POST",body:JSON.stringify({id:m.id,expected_version:m.version,action,confirmed:true})});if(current()){drawEditor();await load(offset);}}catch(e){if(current())addStatus(row,e.message);}finally{btn.disabled=false;}
     });
     button("Histórico",async btn=>{
      btn.disabled=true;try{
       const history=await apiRequest("/v1/materials/history?id="+encodeURIComponent(m.id));if(!current())return;
       const details=element("details");details.open=true;details.append(element("summary","Histórico preservado"));
       const labels={created:"Criado",edited:"Editado",submitted:"Enviado",returned:"Devolvido",published:"Publicado",withdrawn:"Retirado"};
       for(const h of history.items)details.append(element("p",labels[h.action]+" · v"+h.version+" · "+new Date(h.occurred_at).toLocaleString("pt-BR",{timeZone:"America/Fortaleza"})+" · "+h.title+" — "+h.description+(h.url?" · "+h.url:""),"material-text"));
       row.append(details);
      }catch(e){if(current())addStatus(row,e.message);}finally{btn.disabled=false;}
     });
    }
    list.append(row);
   }
   paging.append(element("span","Página "+(Math.floor(offset/50)+1),"panel-count"));
   for(const [label,enabled,next] of [["Anterior",offset>0,offset-50],["Próxima",response.has_more,offset+50]]){
    const btn=element("button",label,"classroom-link-button");btn.type="button";btn.disabled=!enabled;btn.addEventListener("click",()=>load(next));paging.append(btn);
   }
  }catch(e){if(current()&&request===sequence)result.replaceChildren(element("p",e.message,"panel-feedback"));}
 };
 searchForm.addEventListener("submit",e=>{e.preventDefault();load(0);});load(0);
}

const screenTemplates={evento_escolar:"Evento escolar",avaliacoes:"Calendário de avaliações",reuniao:"Reunião escolar"};
const screenStates={scheduled:"Programado",active:"Na janela autorizada",disabled:"Desabilitado",revoked:"Retirado",expired:"Expirado"};
const formatScreenDate=x=>typeof x==="string"&&/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(x)?x.split("-").reverse().join("/"):String(x||"");
const formatScreenStamp=x=>new Date(x).toLocaleString("pt-BR",{timeZone:"America/Fortaleza"});
function renderDisplayNotices(target,config,stamp){
 const inst=activeInstitution.id,current=()=>activeInstitution?.id===inst&&stamp===renderVersion;
 const policy=makeCard("Integração Connect e Display");policy.classList.add("classroom-screen-policy");
 addStatus(policy,config.enabled?"Integração habilitada pelo Master.":"Integração desabilitada. O Classroom funciona normalmente sem Display.");
 addStatus(policy,"Somente modelos institucionais, data e horário são exibidos. Turma e atividade servem para controle interno; nunca são enviados nomes, notas, presença, respostas, títulos livres, arquivos ou links.");
 if(config.master){
  const toggle=element("button",config.enabled?"Desabilitar integração":"Habilitar integração","classroom-action");toggle.type="button";toggle.disabled=!config.enabled&&!config.module_enabled;
  toggle.addEventListener("click",async()=>{if(!current()||!confirm(config.enabled?"Desabilitar e invalidar a geração de avisos?":"Habilitar somente nesta unidade? Nenhum aviso será publicado automaticamente."))return;toggle.disabled=true;
   try{await apiRequest("/v1/display/policy",{method:"POST",body:JSON.stringify({enabled:!config.enabled})});if(current())navigate("telas");}catch(e){if(current())addStatus(policy,e.message);}finally{toggle.disabled=false;}
  });policy.append(toggle);
  if(!config.module_enabled)addStatus(policy,"O Classroom precisa estar habilitado para esta instituição no Portal.");
 }
 target.append(policy);
 if(config.enabled&&config.module_enabled){
  const pane=makeCard("Programar aviso");pane.classList.add("classroom-screen-form");
  const studio=element("a","Abrir Studio AnnA Display ↗","classroom-resource-link");studio.href="https://display.annaone.com.br/";studio.target="_blank";studio.rel="noopener noreferrer";pane.append(studio);
  const help=addStatus(pane,"Selecione a tela empresarial vinculada no Studio. Use os identificadores do canal e da tela ou cole o link de Agendar aviso nesta tela (sem chave). Horário de Brasília.");
  const importField=makeField("Link de agendamento do Display (opcional)","display_link","url");importField.querySelector("input").required=false;pane.append(importField);
  const model=makeSelect("Modelo institucional","template",Object.entries(screenTemplates).map(([id,label])=>({id,label})),"Selecione o modelo");
  const scope=makeSelect("Turma (opcional para aviso institucional)","class_id",[{id:"institution",label:"Unidade inteira"},...(config.classes||[]).map(x=>({id:x.id,label:x.name+" · "+x.school_year}))],"Selecione o escopo");
  const activity=makeSelect("Atividade liberada (opcional)","assignment_id",[],"Sem atividade vinculada");activity.querySelector("select").required=false;
  const channel=makeField("ID do canal","channel_id","text",36),screen=makeField("ID da tela","screen_id","text",36);
  const eventDate=makeField("Data do evento","event_date","date"),eventTime=makeField("Horário do evento (opcional)","event_time","time");eventTime.querySelector("input").required=false;
  const starts=makeField("Exibir a partir de (Brasília)","starts_at","datetime-local"),ends=makeField("Encerrar exibição (Brasília)","ends_at","datetime-local");
  starts.querySelector("input").required=true;ends.querySelector("input").required=true;
  const preview=element("p","Escolha modelo e data.","panel-feedback");pane.append(preview);
  let requestId=null;
  makeForm(pane,[scope,activity,model,channel,screen,eventDate,eventTime,starts,ends,confirmationField("Confirmo a divulgação institucional, sem dados pessoais, na tela selecionada.")],"Confirmar e programar","/v1/display",d=>{
   if(!requestId)requestId=crypto.randomUUID();
   if(d.template==="avaliacoes"&&!d.assignment_id)throw Error("Selecione uma atividade já liberada para avisos de avaliações.");
   return {id:requestId,class_id:d.class_id==="institution"?null:d.class_id,assignment_id:d.assignment_id||null,channel_id:d.channel_id.trim(),screen_id:d.screen_id.trim(),template:d.template,event_date:d.event_date,event_time:d.event_time||null,starts_at:d.starts_at+"-03:00",ends_at:d.ends_at+"-03:00",confirmed:d.confirmed==="on"};
  },"telas");
  const form=pane.querySelector("form");scope.querySelector("select").value="institution";
  const rebuild=()=>{const select=form.elements.assignment_id,old=select.value;select.replaceChildren(element("option","Sem atividade vinculada"));select.options[0].value="";
   for(const a of config.activities||[]){if(a.class_id!==form.elements.class_id.value)continue;const o=element("option",a.title);o.value=a.id;select.append(o);}
   select.value=[...select.options].some(o=>o.value===old)?old:"";select.disabled=form.elements.class_id.value==="institution"||form.elements.template.value==="reuniao";
   if(select.disabled)select.value="";
  };
  scope.querySelector("select").addEventListener("change",rebuild);model.querySelector("select").addEventListener("change",rebuild);rebuild();
  form.addEventListener("input",()=>{preview.textContent=(screenTemplates[form.elements.template.value]||"Modelo institucional")+(form.elements.event_date.value?" · "+formatScreenDate(form.elements.event_date.value):"")+(form.elements.event_time.value?" · "+form.elements.event_time.value:"");});
  importField.querySelector("input").addEventListener("change",e=>{
   try{const u=new URL(e.target.value);const uuid=/^[0-9a-f-]{36}$/i;if(u.origin!=="https://agenda.annaone.com.br"||u.pathname!=="/display/"||u.searchParams.get("institution_id")!==inst||!uuid.test(u.searchParams.get("channel_id")||"")||!uuid.test(u.searchParams.get("screen_id")||""))throw Error();
    form.elements.channel_id.value=u.searchParams.get("channel_id");form.elements.screen_id.value=u.searchParams.get("screen_id");help.textContent="Canal e tela informados para esta unidade. A autorização será conferida no servidor.";
   }catch{help.textContent="Link não corresponde a esta unidade. Use somente os identificadores do canal e da tela.";}
  });
  target.append(pane);
 }
 const history=makeCard("Publicações e histórico");history.classList.add("classroom-screen-history");
 addStatus(history,"A janela autorizada não confirma exibição física. Após retirada ou desconexão, o aviso expira em até 20 segundos; avisos da Agenda têm prioridade.");
 renderList(history,config.notices||[],x=>[screenTemplates[x.template]+" · "+formatScreenDate(x.event_date)+(x.event_time?" · "+x.event_time.slice(0,5):""),(x.class_name||"Unidade inteira")+" · "+screenStates[x.status]+" · "+formatScreenStamp(x.starts_at)+" a "+formatScreenStamp(x.ends_at)],"Nenhum aviso programado.",(row,x)=>{
  if(x.revoked_at||x.status==="expired")return;
  const revoke=element("button","Retirar aviso","classroom-link-button");revoke.type="button";row.append(revoke);
  revoke.addEventListener("click",async()=>{if(!current()||!confirm("Retirar este aviso? O histórico será preservado."))return;revoke.disabled=true;try{await apiRequest("/v1/display/revoke",{method:"POST",body:JSON.stringify({id:x.id})});if(current())navigate("telas");}catch(e){if(current())addStatus(row,e.message);}finally{revoke.disabled=false;}});
 });
 target.append(history);
}

function display(key){
 let view=sections[key]?key:"inicio";
 if(activeRole==='student'&&!['minhas-atividades','minhas-entregas','meus-materiais','configuracoes'].includes(view))view='minhas-atividades';
 if(activeRole!=='student'&&['minhas-atividades','minhas-entregas','meus-materiais'].includes(view))view='inicio';
 if(activeRole==='teacher'&&['turmas','estudantes','telas'].includes(view))view='aulas';
 const d=sections[view];
 const version=++renderVersion;
 document.querySelector("#page-title").textContent=d[0];
 document.querySelector("#page-description").textContent="Ambiente de ensino da AnnA One";
 document.querySelector("#section-title").textContent=view==="inicio"?"Áreas do módulo":view==="turmas"?"Gestão de turmas, alunos e matrículas":view==="atribuicoes"?"Turmas, disciplinas e histórico":view==="estudantes"?"Contas, matrículas e histórico":view==="minhas-atividades"?"Atividades publicadas para suas turmas":view==="minhas-entregas"?"Recibos e devolutivas oficiais":view==="telas"?"Avisos institucionais autorizados":view==="biblioteca"?"Gestão e liberação de materiais digitais":view==="meus-materiais"?"Materiais publicados para suas turmas":view==="aulas"?"Planejamento de aulas":view==="atividades"?"Atividades pedagógicas":view==="correcoes"?"Correção e devolutiva":view==="configuracoes"?"Instituição e perfil":"Áreas do módulo";
 document.querySelector(".notice").hidden=activeRole==="student"||view!=="inicio";
 const target=document.querySelector("#module-cards");target.dataset.workspace=view;target.replaceChildren();
 if(["inicio","turmas","atribuicoes","estudantes","minhas-atividades","minhas-entregas","meus-materiais","biblioteca","telas","aulas","atividades","correcoes"].includes(view)){
  const toolbar=element("div",null,"classroom-view-actions");
  const refresh=element("button","Atualizar dados","classroom-refresh");
  refresh.type="button";
  refresh.addEventListener("click",()=>display(view));
  toolbar.append(refresh);
  target.append(toolbar);
 }
 if(view==="inicio")renderHome(target);
 else if(["turmas","atribuicoes","estudantes","minhas-atividades","minhas-entregas","meus-materiais","biblioteca","telas","aulas","atividades","correcoes"].includes(view))renderWorkspace(view,target,version);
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
 const institution=preferredId?scopes.find(item=>item.id===preferredId):scopes.find(item=>item.id===pendingEduplayResource?.organizationId)||scopes[0];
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
 if(legacyWorker&&shareNonce){pendingEduplayQuiz=null;pendingEduplayResource=null;blocked("Sessão local encerrada. Finalize também a sessão no Portal.");location.replace("https://annaone.com.br/app/classroom-sessao.html?mode=logout");return;}
 if(!authClient)return;
 signoutButton.disabled=true;
 try{
  const result=await authClient.signOut();
  if(result?.error)throw Error("Erro ao sair");
  pendingEduplayQuiz=null;pendingEduplayResource=null;
  blocked("Sessão encerrada.");
  location.replace("https://annaone.com.br/app/login-neon.html?next=classroom&signed_out=1");
 }catch{window.alert("Não foi possível encerrar a sessão. Tente novamente.");}
 finally{signoutButton.disabled=false;}
});
blocked("Verificando acesso institucional...");
if(legacyWorker&&!shareNonce)location.replace("https://annaone.com.br/modules/anna-classroom/public/"+location.hash);
else authenticate();
