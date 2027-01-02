import http from 'node:http';
import {pathToFileURL} from 'node:url';
import { Pool } from 'pg';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {inspectEduplayResource,linkEduplayResource} from './eduplay-resource.mjs';
import {scopeClassroomClient} from './institution-scope.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
const validName=(x,max)=>typeof x==='string'&&x.trim().length>=1&&x.trim().length<=max;
function parseDeadline(value){
 if(value===null||value===undefined||value==='')return null;
 if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value)&&Number.isFinite(Date.parse(value))){
  const day=value.slice(0,10),midnight=new Date(day+'T00:00:00Z');
  if(Number.isFinite(midnight.getTime())&&midnight.toISOString().slice(0,10)===day)return new Date(value).toISOString();
 }
 throw Object.assign(new Error('Prazo inválido. Informe data e horário com fuso.'),{status:400});
}

// GameLab v0.3 -> Classroom: snapshot validado no servidor. As respostas
// corretas só ficam no banco, nunca são incluídas nas listagens públicas.
function normalizeEduPlayQuiz(value){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const title=typeof value.title==='string'?value.title.trim():'';
 const subject=typeof value.subject==='string'?value.subject.trim():'';
 if(!validName(title,100)||subject.length>80||!Array.isArray(value.questions)||value.questions.length<1||value.questions.length>20)return null;
 const questions=[];
 for(const question of value.questions){
  if(!question||typeof question!=='object'||Array.isArray(question))return null;
  const prompt=typeof question.prompt==='string'?question.prompt.trim():'';
  const type=question.type==='boolean'?'boolean':question.type==='multiple'?'multiple':null;
  const options=question.options;
  const n=type==='boolean'?2:4;
  if(!type||!validName(prompt,300)||!Array.isArray(options)||options.length!==n)return null;
  if(!options.every(option=>validName(option,180)))return null;
  if(!Number.isInteger(question.correct)||question.correct<0||question.correct>=n)return null;
  const difficulty=['easy','medium','hard'].includes(question.difficulty)?question.difficulty:'medium';
  questions.push({prompt,type,options:options.map(option=>option.trim()),correct:question.correct,difficulty});
 }
 return {format:'anna-eduplay-quiz-v1',title,subject,questions};
}

function evaluationProjection(row){
 const {eduplay_quiz:quiz,...data}=row;
 if(!quiz?.questions?.length)return data;
 try{
  const answer=JSON.parse(data.answer);
  if(answer.format!=='anna-eduplay-response-v1'||!Array.isArray(answer.answers)||answer.answers.length!==quiz.questions.length)return data;
  const quiz_review=quiz.questions.map((q,i)=>({prompt:q.prompt,selected:q.options[answer.answers[i]]??'Não identificado',expected:q.options[q.correct]??'Não identificado',correct:answer.answers[i]===q.correct}));
  return {...data,answer:null,quiz_review,suggested_grade:Math.round(10000*quiz_review.filter(q=>q.correct).length/quiz_review.length)/100};
 }catch{return data;}
}
async function body(req){
 const chunks=[];let bytes=0;
 for await(const chunk of req){bytes+=chunk.length;if(bytes>32768)throw Object.assign(new Error('Corpo grande demais'),{status:413});chunks.push(chunk);}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw Object.assign(new Error('JSON inválido'),{status:400})}
}
async function authenticate(req,jwks,authIssuer){
 const header=req.headers.authorization||'';
 if(header.length>8192)throw Object.assign(new Error('Token inválido'),{status:401});
 const match=/^Bearer ([A-Za-z0-9._~-]+)$/.exec(header);
 if(!match)throw Object.assign(new Error('Token obrigatório'),{status:401});
 const {payload}=await jwtVerify(match[1],jwks,{issuer:authIssuer,algorithms:['EdDSA'],requiredClaims:['iss','sub','exp']});
 if(typeof payload.sub!=='string'||!UUID.test(payload.sub))throw Object.assign(new Error('Identidade inválida'),{status:401});
 return payload.sub;
}
async function permission(db,userId,institutionId,pathname,method){
 // Administrador mantém direitos completos. Professor só pode consultar
 // turmas/aulas/atividades e criar conteúdo; estudantes e matrículas são restritos.
 const teacherRoute=(pathname==='/v1/materials'&&['GET','POST'].includes(method))||
 (pathname==='/v1/materials/history'&&method==='GET')||
 (pathname==='/v1/materials/action'&&method==='POST')||(pathname==='/v1/classes'&&method==='GET')||
 (pathname==='/v1/lessons'&&['GET','POST'].includes(method))||
 (pathname==='/v1/assignments'&&['GET','POST'].includes(method))||
 (['/v1/eduplay/share','/v1/eduplay/inspect'].includes(pathname)&&method==='POST')||
 (pathname==='/v1/resources/share'&&method==='POST')||
 (pathname==='/v1/teaching-assignments'&&method==='GET')||
 (pathname==='/v1/rubrics'&&['GET','POST'].includes(method))||
 (['/v1/evaluations','/v1/evaluations/history'].includes(pathname)&&method==='GET')||
 (['/v1/evaluations/save','/v1/evaluations/action'].includes(pathname)&&method==='POST');
 const studentRoute=(['/v1/student/activities','/v1/student/receipts','/v1/student/materials'].includes(pathname)&&method==='GET')||(pathname==='/v1/student/submissions'&&method==='POST');
 const q=await db.query(
  'SELECT anna_classroom.can_manage_institution($1::uuid,$2::uuid) AS admin, anna_classroom.can_author_eduplay($1::uuid,$2::uuid) AS author, anna_classroom.current_student($1::uuid,$2::uuid) IS NOT NULL AS student',
  [userId,institutionId]
 );
 const access=q.rows[0];
 if(studentRoute?access?.student!==true:(access?.admin!==true&&!(teacherRoute&&access?.author===true)))
  throw Object.assign(new Error('Acesso institucional ou módulo não autorizado'),{status:403});
 return access;
}
export function createHandler({pool,jwks,authIssuer,allowedOrigins,eduplayFetcher=fetch}){
return async function handler(req,res){
 res.setHeader('Vary','Origin');
 const requestedOrigin=req.headers.origin;
 if(requestedOrigin&&!allowedOrigins.has(requestedOrigin))return send(res,403,{error:'Origem não autorizada'});
 if(requestedOrigin&&allowedOrigins.has(requestedOrigin)){
  res.setHeader('Access-Control-Allow-Origin',requestedOrigin);
  res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type, X-Institution-Id');
 }
 res.setHeader('X-Frame-Options','DENY');
 if(req.method==='OPTIONS')return requestedOrigin&&allowedOrigins.has(requestedOrigin)?send(res,204,{}):send(res,403,{error:'Origem não autorizada'});
 const requestUrl=new URL(req.url||'/', 'http://localhost'),pathname=requestUrl.pathname;
 if(pathname==='/health'&&req.method==='GET')return send(res,200,{status:'ok',service:'anna-classroom-api',version:'0.3.9'});
 if(!['GET','POST'].includes(req.method))return send(res,405,{error:'Método não permitido'});
 if(!['/v1/classes','/v1/students','/v1/enrollments','/v1/lessons','/v1/assignments','/v1/submissions','/v1/overview','/v1/access','/v1/eduplay/share','/v1/eduplay/inspect','/v1/resources/share','/v1/teaching-assignments','/v1/teaching-assignments/status','/v1/teaching-assignments/history','/v1/teacher-directory','/v1/student-directory','/v1/student-accounts','/v1/student-accounts/status','/v1/student-accounts/history','/v1/assignments/visibility','/v1/student/activities','/v1/student/submissions','/v1/student/receipts','/v1/rubrics','/v1/evaluations','/v1/evaluations/history','/v1/evaluations/save','/v1/evaluations/action','/v1/materials','/v1/materials/history','/v1/materials/action','/v1/student/materials','/v1/display','/v1/display/policy','/v1/display/revoke'].includes(pathname))return send(res,404,{error:'Rota inexistente'});
 try{
  let userId;
  try { userId=await authenticate(req,jwks,authIssuer); }
  catch { return send(res,401,{error:'Sessão inválida ou expirada'}); }
  if(pathname==='/v1/access'){
   if(req.method!=='GET')return send(res,405,{error:'Método não permitido'});
   const client=await pool.connect();
   try{
    const result=await client.query('SELECT id,name,anna_classroom.can_manage_institution($1::uuid,id) AS administrator,anna_classroom.current_student($1::uuid,id) IS NOT NULL AS student FROM anna_classroom.authorized_institution($1::uuid)',[userId]);
    if(!result.rows.length)return send(res,403,{error:'Classroom não habilitado para esta conta ou instituição'});
    return send(res,200,{authorized:true,institutions:result.rows});
   }finally{client.release();}
  }
  const institutionId=req.headers['x-institution-id'];
  if(typeof institutionId!=='string'||!UUID.test(institutionId))return send(res,400,{error:'Instituição inválida'});
  const client=scopeClassroomClient(await pool.connect(),institutionId);
  try{
   const access=await permission(client,userId,institutionId,pathname,req.method);
   if(pathname==='/v1/display'&&req.method==='GET'){
    const result=await client.query('SELECT anna_classroom.display_management($1,$2) AS config',[userId,institutionId]);
    if(!result.rows[0]?.config)return send(res,403,{error:'Integração não autorizada'});
    return send(res,200,result.rows[0].config);
   }
   if(['/v1/display/policy','/v1/display/revoke'].includes(pathname)&&req.method!=='POST')return send(res,405,{error:'Método não permitido'});
   if(req.method==='GET'&&['/v1/materials','/v1/student/materials'].includes(pathname)){
    const search=(requestUrl.searchParams.get('q')||'').trim(),offset=Number(requestUrl.searchParams.get('offset')||0);
    if(search.length>150||!Number.isInteger(offset)||offset<0||offset>100000)return send(res,400,{error:'Pesquisa inválida'});
    const result=pathname==='/v1/student/materials'?
      await client.query('SELECT * FROM anna_classroom.student_materials($1,$2,$3,$4)',[userId,institutionId,search,offset]):
      await client.query(`SELECT m.id,m.class_id,m.teaching_assignment_id,m.title,m.kind,m.description,m.url,m.state,m.version,m.published_at,
       c.name AS class_name,COALESCE(ta.subject,'Material institucional') AS subject
       FROM anna_classroom.materials m JOIN anna_classroom.classes c ON c.id=m.class_id AND c.institution_id=m.institution_id
       LEFT JOIN anna_classroom.teacher_assignments ta ON ta.id=m.teaching_assignment_id AND ta.institution_id=m.institution_id
       WHERE m.institution_id=$1 AND (anna_classroom.can_manage_institution($2,$1) OR anna_classroom.can_plan_lesson($2,$1,m.class_id,m.teaching_assignment_id))
       AND strpos(lower(concat_ws(' ',m.title,c.name,ta.subject,m.kind)),lower($3))>0 ORDER BY m.changed_at DESC,m.id LIMIT 51 OFFSET $4`,[institutionId,userId,search,offset]);
    return send(res,200,{items:result.rows.slice(0,50),has_more:result.rows.length>50});
   }
   if(req.method==='GET'&&pathname==='/v1/materials/history'){
    const id=requestUrl.searchParams.get('id');if(!UUID.test(String(id||'')))return send(res,400,{error:'Material inválido'});
    const allowed=await client.query('SELECT anna_classroom.can_access_material($1,$2,$3) AS ok',[userId,institutionId,id]);
    if(!allowed.rows[0]?.ok)return send(res,403,{error:'Material não autorizado'});
    const result=await client.query(`SELECT h.action,h.version,h.occurred_at,h.snapshot->>'title' AS title,
     h.snapshot->>'kind' AS kind,h.snapshot->>'description' AS description,h.snapshot->>'url' AS url
     FROM anna_classroom.material_history h WHERE h.institution_id=$1 AND h.material_id=$2 AND anna_classroom.can_access_material($3,$1,h.material_id)
     ORDER BY h.version DESC LIMIT 100`,[institutionId,id,userId]);return send(res,200,{items:result.rows});
   }
   if(['/v1/student/materials','/v1/materials/history'].includes(pathname)||(pathname==='/v1/materials/action'&&req.method!=='POST'))return send(res,405,{error:'Método não permitido'});
   if(req.method==='GET'&&pathname==='/v1/student/receipts'){
    const result=await client.query('SELECT * FROM anna_classroom.student_receipts($1,$2)',[userId,institutionId]);return send(res,200,{items:result.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/rubrics'){
    const result=await client.query(`SELECT a.id AS assignment_id,a.title,l.title AS lesson_title,
      COALESCE(er.criteria,'[{"label":"Desempenho na atividade","max_points":100}]'::jsonb) AS criteria,
      EXISTS(SELECT 1 FROM anna_classroom.evaluation_reviews r JOIN anna_classroom.submissions s ON s.id=r.submission_id AND s.institution_id=r.institution_id WHERE s.assignment_id=a.id AND s.institution_id=a.institution_id) AS locked
      FROM anna_classroom.assignments a JOIN anna_classroom.lessons l ON l.id=a.lesson_id AND l.institution_id=a.institution_id
      LEFT JOIN anna_classroom.evaluation_rubrics er ON er.assignment_id=a.id AND er.institution_id=a.institution_id
      WHERE a.institution_id=$1 AND anna_classroom.can_access_lesson($2,$1,l.id) ORDER BY a.created_at DESC LIMIT 100`,[institutionId,userId]);
    return send(res,200,{items:result.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/evaluations'){
    const result=await client.query(`SELECT s.id AS submission_id,s.assignment_id,s.submitted_at,st.display_name AS student_name,a.title AS assignment_title,c.name AS class_name,ta.subject,s.answer,a.eduplay_quiz,
      s.grade AS official_grade,s.feedback AS official_feedback,r.grade AS draft_grade,r.feedback AS draft_feedback,r.scores,
      COALESCE(r.criteria,er.criteria,'[{"label":"Desempenho na atividade","max_points":100}]'::jsonb) AS criteria,
      COALESCE(r.state,'unreviewed') AS state,COALESCE(r.version,0) AS version
      FROM anna_classroom.submissions s JOIN anna_classroom.students st ON st.id=s.student_id AND st.institution_id=s.institution_id
      JOIN anna_classroom.assignments a ON a.id=s.assignment_id AND a.institution_id=s.institution_id
      JOIN anna_classroom.lessons l ON l.id=a.lesson_id AND l.institution_id=a.institution_id
      JOIN anna_classroom.classes c ON c.id=l.class_id AND c.institution_id=l.institution_id
      LEFT JOIN anna_classroom.teacher_assignments ta ON ta.id=l.teaching_assignment_id AND ta.institution_id=l.institution_id
      LEFT JOIN anna_classroom.evaluation_reviews r ON r.submission_id=s.id AND r.institution_id=s.institution_id
      LEFT JOIN anna_classroom.evaluation_rubrics er ON er.assignment_id=a.id AND er.institution_id=a.institution_id
      WHERE s.institution_id=$1 AND anna_classroom.can_review_submission($2,$1,s.id) ORDER BY s.submitted_at DESC,s.id LIMIT 100`,[institutionId,userId]);
    return send(res,200,{items:result.rows.map(evaluationProjection)});
   }
   if(req.method==='GET'&&pathname==='/v1/evaluations/history'){
    const id=requestUrl.searchParams.get('submission_id');if(!UUID.test(String(id||'')))return send(res,400,{error:'Entrega inválida'});
    const allowed=await client.query('SELECT anna_classroom.can_review_submission($1,$2,$3) AS ok',[userId,institutionId,id]);
    if(!allowed.rows[0]?.ok)return send(res,403,{error:'Entrega não autorizada'});
    const result=await client.query(`SELECT h.action,h.version,h.occurred_at,h.actor_id,h.reason,h.snapshot->>'grade' AS grade,h.snapshot->>'feedback' AS feedback,h.snapshot->>'official_grade_before' AS previous_official_grade
     FROM anna_classroom.evaluation_history h WHERE h.institution_id=$1 AND h.submission_id=$2 AND anna_classroom.can_review_submission($3,$1,h.submission_id)
     ORDER BY h.version DESC LIMIT 100`,[institutionId,id,userId]);return send(res,200,{items:result.rows});
   }
   if(['/v1/student/receipts','/v1/evaluations','/v1/evaluations/history'].includes(pathname))return send(res,405,{error:'Método não permitido'});
   if(['/v1/evaluations/save','/v1/evaluations/action'].includes(pathname)&&req.method!=='POST')return send(res,405,{error:'Método não permitido'});
   if(req.method==='GET'&&pathname==='/v1/student/activities'){
    const result=await client.query('SELECT * FROM anna_classroom.student_activities($1,$2)',[userId,institutionId]);
    return send(res,200,{items:result.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/student-directory'){
    const result=await client.query('SELECT id,display_name,email FROM anna_classroom.student_directory($1,$2)',[userId,institutionId]);
    return send(res,200,{items:result.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/student-accounts'){
    const result=await client.query(`SELECT sa.id,sa.student_id,sa.user_id,sa.active,sa.created_at,sa.changed_at,st.display_name AS student_name,d.display_name AS account_name,d.email
      FROM anna_classroom.student_accounts sa JOIN anna_classroom.students st ON st.id=sa.student_id AND st.institution_id=sa.institution_id
      LEFT JOIN anna_classroom.student_directory($2,$1) d ON d.id=sa.user_id
      WHERE sa.institution_id=$1 AND anna_classroom.can_manage_institution($2,$1) ORDER BY sa.active DESC,st.display_name,sa.id LIMIT 500`,[institutionId,userId]);
    return send(res,200,{items:result.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/student-accounts/history'){
    const result=await client.query(`SELECT h.link_id,h.action,h.occurred_at,h.actor_id,st.display_name AS student_name
      FROM anna_classroom.student_account_history h JOIN anna_classroom.student_accounts sa ON sa.id=h.link_id AND sa.institution_id=h.institution_id
      JOIN anna_classroom.students st ON st.id=sa.student_id AND st.institution_id=sa.institution_id
      WHERE h.institution_id=$1 AND anna_classroom.can_manage_institution($2,$1) ORDER BY h.occurred_at DESC,h.id DESC LIMIT 100`,[institutionId,userId]);
    return send(res,200,{items:result.rows});
   }
   if(['/v1/student/activities','/v1/student-directory','/v1/student-accounts/history'].includes(pathname))return send(res,405,{error:'Método não permitido'});
   if(['/v1/student/submissions','/v1/student-accounts/status','/v1/assignments/visibility'].includes(pathname)&&req.method!=='POST')return send(res,405,{error:'Método não permitido'});
   if(req.method==='GET'&&pathname==='/v1/overview'){
    const stats=await client.query('SELECT (SELECT count(*) FROM anna_classroom.classes WHERE institution_id=$1) AS classes,(SELECT count(*) FROM anna_classroom.students WHERE institution_id=$1) AS students,(SELECT count(*) FROM anna_classroom.enrollments WHERE institution_id=$1) AS enrollments,(SELECT count(*) FROM anna_classroom.lessons WHERE institution_id=$1) AS lessons,(SELECT count(*) FROM anna_classroom.assignments WHERE institution_id=$1) AS assignments,(SELECT count(*) FROM anna_classroom.submissions WHERE institution_id=$1) AS submissions',[institutionId]);
    return send(res,200,{stats:stats.rows[0]});
   }
   if(pathname==='/v1/overview')return send(res,405,{error:'Método não permitido'});
   if(req.method==='GET'&&pathname==='/v1/classes'){
    const rows=await client.query(`SELECT c.id,c.name,c.school_year,c.created_at FROM anna_classroom.classes c
      WHERE c.institution_id=$1 AND (anna_classroom.can_manage_institution($2,$1) OR EXISTS(
       SELECT 1 FROM anna_classroom.teacher_assignments ta WHERE ta.institution_id=c.institution_id AND ta.class_id=c.id AND ta.teacher_id=$2 AND ta.active AND anna_classroom.can_author_eduplay($2,$1)))
      ORDER BY c.created_at DESC LIMIT 100`,[institutionId,userId]);
    return send(res,200,{items:rows.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/teacher-directory'){
    const result=await client.query('SELECT id,display_name,email FROM anna_classroom.teacher_directory($1,$2)',[userId,institutionId]);
    return send(res,200,{items:result.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/teaching-assignments'){
    const result=await client.query(`SELECT ta.id,ta.class_id,ta.teacher_id,ta.subject,ta.active,ta.created_at,ta.changed_at,c.name AS class_name,c.school_year,
      d.display_name AS teacher_name
      FROM anna_classroom.teacher_assignments ta JOIN anna_classroom.classes c ON c.id=ta.class_id AND c.institution_id=ta.institution_id
      LEFT JOIN anna_classroom.teacher_directory($2,$1) d ON d.id=ta.teacher_id
      WHERE ta.institution_id=$1 AND (anna_classroom.can_manage_institution($2,$1) OR (ta.teacher_id=$2 AND ta.active AND anna_classroom.can_author_eduplay($2,$1)))
      ORDER BY ta.active DESC,c.school_year DESC,c.name,ta.subject,ta.id LIMIT 500`,[institutionId,userId]);
    return send(res,200,{items:result.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/teaching-assignments/history'){
    const result=await client.query(`SELECT h.assignment_id,h.action,h.occurred_at,h.actor_id,ta.subject,c.name AS class_name,c.school_year
      FROM anna_classroom.teacher_assignment_history h JOIN anna_classroom.teacher_assignments ta ON ta.id=h.assignment_id AND ta.institution_id=h.institution_id
      JOIN anna_classroom.classes c ON c.id=ta.class_id AND c.institution_id=ta.institution_id
      WHERE h.institution_id=$1 AND anna_classroom.can_manage_institution($2,$1) ORDER BY h.occurred_at DESC,h.id DESC LIMIT 100`,[institutionId,userId]);
    return send(res,200,{items:result.rows});
   }
   if(pathname==='/v1/teacher-directory'||pathname==='/v1/teaching-assignments/history')return send(res,405,{error:'Método não permitido'});
   if(pathname==='/v1/teaching-assignments/status'&&req.method!=='POST')return send(res,405,{error:'Método não permitido'});
   if(req.method==='GET'&&pathname==='/v1/students'){
    const rows=await client.query('SELECT id,display_name,created_at FROM anna_classroom.students WHERE institution_id=$1 ORDER BY display_name LIMIT 100',[institutionId]);
    return send(res,200,{items:rows.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/enrollments'){
    const rows=await client.query('SELECT e.id,e.class_id,e.student_id,e.enrolled_at,c.name AS class_name,c.school_year,s.display_name AS student_name FROM anna_classroom.enrollments e JOIN anna_classroom.classes c ON c.id=e.class_id AND c.institution_id=e.institution_id JOIN anna_classroom.students s ON s.id=e.student_id AND s.institution_id=e.institution_id WHERE e.institution_id=$1 ORDER BY c.name,s.display_name LIMIT 500',[institutionId]);
    return send(res,200,{items:rows.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/lessons'){
    const rows=await client.query('SELECT l.id,l.class_id,l.teaching_assignment_id,l.title,l.description,l.created_at,c.name AS class_name,ta.subject FROM anna_classroom.lessons l JOIN anna_classroom.classes c ON c.id=l.class_id AND c.institution_id=l.institution_id LEFT JOIN anna_classroom.teacher_assignments ta ON ta.id=l.teaching_assignment_id AND ta.institution_id=l.institution_id WHERE l.institution_id=$1 AND anna_classroom.can_access_lesson($2,$1,l.id) ORDER BY l.created_at DESC LIMIT 100',[institutionId,userId]);
    return send(res,200,{items:rows.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/assignments'){
    const rows=await client.query('SELECT a.id,a.lesson_id,a.title,a.instructions,a.due_at,a.created_at,(a.eduplay_quiz IS NOT NULL) AS from_eduplay,a.resource_source,a.resource_url,a.student_visible,a.published_at,l.title AS lesson_title FROM anna_classroom.assignments a JOIN anna_classroom.lessons l ON l.id=a.lesson_id AND l.institution_id=a.institution_id WHERE a.institution_id=$1 AND anna_classroom.can_access_lesson($2,$1,l.id) ORDER BY a.created_at DESC LIMIT 100',[institutionId,userId]);
    return send(res,200,{items:rows.rows});
   }
   if(req.method==='GET'&&pathname==='/v1/submissions'){
    const rows=await client.query('SELECT s.id,s.student_id,s.assignment_id,s.submitted_at,s.grade,s.feedback,st.display_name AS student_name,a.title AS assignment_title FROM anna_classroom.submissions s JOIN anna_classroom.students st ON st.id=s.student_id AND st.institution_id=s.institution_id JOIN anna_classroom.assignments a ON a.id=s.assignment_id AND a.institution_id=s.institution_id WHERE s.institution_id=$1 ORDER BY s.submitted_at DESC LIMIT 100',[institutionId]);
    return send(res,200,{items:rows.rows});
   }
   if(pathname==='/v1/submissions')return send(res,405,{error:'Cadastro de entregas reservado ao fluxo de estudantes'});
   if(req.headers['content-type']?.split(';')[0]?.trim()!=='application/json')return send(res,415,{error:'Esperado application/json'});
   const data=await body(req);
   if(!data||typeof data!=='object'||Array.isArray(data))return send(res,400,{error:'Objeto JSON necessário'});
   if(pathname==='/v1/display/policy'){
    if(Object.keys(data).length!==1||typeof data.enabled!=='boolean')return send(res,400,{error:'Configuração inválida'});
    const result=await client.query('SELECT anna_classroom.set_display_policy($1,$2,$3) AS ok',[userId,institutionId,data.enabled]);
    return result.rows[0]?.ok?send(res,200,{enabled:data.enabled}):send(res,403,{error:'Somente o Master pode habilitar integração de instituição autorizada'});
   }
   if(pathname==='/v1/display/revoke'){
    if(Object.keys(data).length!==1||!UUID.test(String(data.id||'')))return send(res,400,{error:'Aviso inválido'});
    const result=await client.query('SELECT anna_classroom.revoke_display_notice($1,$2,$3) AS ok',[userId,institutionId,data.id]);
    return result.rows[0]?.ok?send(res,200,{revoked:true}):send(res,409,{error:'Aviso não autorizado ou já retirado'});
   }
   if(pathname==='/v1/display'){
    const fields=['id','class_id','assignment_id','channel_id','screen_id','template','event_date','event_time','starts_at','ends_at','confirmed'];
    const date=x=>typeof x==='string'&&/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
    const stamp=x=>typeof x==='string'&&/^20[0-9]{2}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?-03:00$/.test(x)&&date(x.slice(0,10))&&Number.isFinite(Date.parse(x));
    if(!Object.keys(data).every(k=>fields.includes(k))||![data.id,data.channel_id,data.screen_id].every(x=>UUID.test(String(x||'')))||
      ![data.class_id,data.assignment_id].every(x=>x===null||UUID.test(String(x||'')))||!['avaliacoes','evento_escolar','reuniao'].includes(data.template)||
      !date(data.event_date)||!(data.event_time===null||typeof data.event_time==='string'&&/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(data.event_time))||
      !stamp(data.starts_at)||!stamp(data.ends_at)||Date.parse(data.ends_at)<=Date.now()||Date.parse(data.ends_at)<=Date.parse(data.starts_at)||Date.parse(data.ends_at)-Date.parse(data.starts_at)>31*86400000||data.confirmed!==true)
      return send(res,400,{error:'Informe modelo fixo, tela, turma, datas e confirmação válidas'});
    const result=await client.query('SELECT anna_classroom.publish_display_notice($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS id',[userId,institutionId,data.id,data.class_id,data.assignment_id,data.channel_id,data.screen_id,data.template,data.event_date,data.event_time,data.starts_at,data.ends_at]);
    return result.rows[0]?.id?send(res,201,{item:{id:result.rows[0].id}}):send(res,409,{error:'Integração, atividade, tela ou instituição não autorizada; confira o histórico'});
   }
   if(pathname==='/v1/materials'){
    const id=data.id??null,assignment=data.teaching_assignment_id??null,description=data.description??'';
    if((id!==null&&!UUID.test(String(id)))||!UUID.test(String(data.class_id||''))||(assignment!==null&&!UUID.test(String(assignment)))||
      !validName(data.title,150)||!['text','link','ebook','video'].includes(data.kind)||typeof description!=='string'||description.length>5000||
      !Number.isInteger(data.expected_version)||data.expected_version<0||(id===null&&data.expected_version!==0))return send(res,400,{error:'Informe turma, tipo, título e versão válidos'});
    let url=null;
    if(data.kind==='text'){
      if(!description.trim()||data.url)return send(res,400,{error:'Informe o texto sem endereço externo'});
    }else{
      try{
       if(typeof data.url!=='string'||data.url.length>2048||!/^https:\/\//i.test(data.url)||/[\s\\]/.test(data.url))throw Error();
       const parsed=new URL(data.url);if(parsed.protocol!=='https:'||parsed.username||parsed.password||!parsed.hostname||parsed.href.length>2048)throw Error();
       url=parsed.href;if(!/^https:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?(?:[/?#].*)?$/.test(url))throw Error();
      }catch{return send(res,400,{error:'Informe um endereço HTTPS válido, sem credenciais'});}
    }
    const result=await client.query('SELECT anna_classroom.save_material($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS id',[userId,institutionId,id,data.class_id,assignment,data.title.trim(),data.kind,description.trim(),url,data.expected_version]);
    if(!result.rows[0]?.id)return send(res,409,{error:'Material não autorizado, publicado ou versão desatualizada'});
    return send(res,id?200:201,{item:{id:result.rows[0].id}});
   }
   if(pathname==='/v1/materials/action'){
    if(!UUID.test(String(data.id||''))||!Number.isInteger(data.expected_version)||data.expected_version<1||
      !['submit','return','publish','withdraw'].includes(data.action)||data.confirmed!==true)return send(res,400,{error:'Informe material, versão e confirmação'});
    if(data.action!=='submit'&&access.admin!==true)return send(res,403,{error:'Somente a administração pode liberar ou retirar materiais'});
    const result=await client.query('SELECT anna_classroom.transition_material($1,$2,$3,$4,$5) AS version',[userId,institutionId,data.id,data.action,data.expected_version]);
    if(!result.rows[0]?.version)return send(res,409,{error:'Material não autorizado ou situação/versão desatualizada'});
    return send(res,200,{version:result.rows[0].version});
   }
   if(pathname==='/v1/rubrics'){
    if(!UUID.test(String(data.assignment_id||''))||!Array.isArray(data.criteria)||data.criteria.length<1||data.criteria.length>10||
       data.criteria.some(x=>!x||Object.keys(x).length!==2||!validName(x.label,120)||!Number.isInteger(x.max_points)||x.max_points<1||x.max_points>100)||
       data.criteria.reduce((n,x)=>n+x.max_points,0)!==100)return send(res,400,{error:'Informe até dez critérios, somando exatamente 100 pontos'});
    const result=await client.query('SELECT anna_classroom.set_evaluation_rubric($1,$2,$3,$4::jsonb) AS ok',[userId,institutionId,data.assignment_id,JSON.stringify(data.criteria)]);
    if(!result.rows[0]?.ok)return send(res,409,{error:'Rubrica inválida, atividade sem autorização ou já existe correção'});
    return send(res,200,{changed:true});
   }
   if(pathname==='/v1/evaluations/save'){
    if(!UUID.test(String(data.submission_id||''))||!Number.isInteger(data.expected_version)||data.expected_version<0||
      !Array.isArray(data.scores)||data.scores.length<1||data.scores.length>10||
      data.scores.some(x=>typeof x!=='number'||!Number.isFinite(x)||x<0||x>100||Math.abs(x*100-Math.round(x*100))>1e-7)||!validName(data.feedback,4000))return send(res,400,{error:'Informe pontuações, devolutiva e versão da entrega'});
    const result=await client.query('SELECT anna_classroom.save_evaluation($1,$2,$3,$4::numeric[],$5,$6) AS version',[userId,institutionId,data.submission_id,data.scores,data.feedback.trim(),data.expected_version]);
    if(!result.rows[0]?.version)return send(res,409,{error:'Correção não autorizada, versão desatualizada ou pontuação fora dos critérios'});
    return send(res,200,{version:result.rows[0].version});
   }
   if(pathname==='/v1/evaluations/action'){
    if(!UUID.test(String(data.submission_id||''))||!Number.isInteger(data.expected_version)||data.expected_version<1||
      !['submit','release','return','reopen'].includes(data.action)||data.confirmed!==true||
      (['return','reopen'].includes(data.action)&&!validName(data.reason,1000)))return send(res,400,{error:'Informe ação, confirmação e motivo quando necessário'});
    if(data.action!=='submit'&&access.admin!==true)return send(res,403,{error:'Apenas a administração pode liberar, devolver ou reabrir'});
    const result=await client.query('SELECT anna_classroom.transition_evaluation($1,$2,$3,$4,$5,$6) AS version',[userId,institutionId,data.submission_id,data.action,data.expected_version,data.reason??null]);
    if(!result.rows[0]?.version)return send(res,409,{error:'Transição não autorizada, situação incorreta ou versão desatualizada'});
    return send(res,200,{version:result.rows[0].version});
   }
   if(pathname==='/v1/student-accounts'){
    if(!UUID.test(String(data.student_id||''))||!UUID.test(String(data.user_id||''))||data.confirmed!==true)return send(res,400,{error:'Selecione a matrícula, conta central e confirme a identidade'});
    const result=await client.query('SELECT anna_classroom.create_student_account($1,$2,$3,$4) AS id',[userId,institutionId,data.student_id,data.user_id]);
    if(!result.rows[0]?.id)return send(res,409,{error:'Conta ou matrícula não autorizada, ou vínculo existente. Confira e reative se necessário.'});
    return send(res,201,{item:{id:result.rows[0].id}});
   }
   if(pathname==='/v1/student-accounts/status'){
    if(!UUID.test(String(data.id||''))||typeof data.active!=='boolean')return send(res,400,{error:'Informe vínculo e situação'});
    const result=await client.query('SELECT anna_classroom.change_student_account($1,$2,$3,$4) AS ok',[userId,institutionId,data.id,data.active]);
    if(!result.rows[0]?.ok)return send(res,403,{error:'Vínculo inexistente ou não autorizado'});
    return send(res,200,{changed:true});
   }
   if(pathname==='/v1/assignments/visibility'){
    if(!UUID.test(String(data.assignment_id||''))||typeof data.visible!=='boolean'||data.confirmed!==true)return send(res,400,{error:'Informe atividade, situação e confirmação'});
    const result=await client.query('SELECT anna_classroom.set_activity_visibility($1,$2,$3,$4) AS ok',[userId,institutionId,data.assignment_id,data.visible]);
    if(!result.rows[0]?.ok)return send(res,403,{error:'Atividade não autorizada'});
    return send(res,200,{changed:true});
   }
   if(pathname==='/v1/student/submissions'){
    if(Object.keys(data).some(key=>!['assignment_id','answer','quiz_answers'].includes(key))||!UUID.test(String(data.assignment_id||'')))return send(res,400,{error:'Informe apenas a atividade e sua resposta'});
    const answer=data.answer??null,quizAnswers=data.quiz_answers??null;
    if(answer!==null&&(typeof answer!=='string'||!validName(answer,4000)))return send(res,400,{error:'Resposta inválida'});
    if(quizAnswers!==null&&(!Array.isArray(quizAnswers)||quizAnswers.length<1||quizAnswers.length>20||quizAnswers.some(x=>!Number.isInteger(x)||x<0||x>3)))return send(res,400,{error:'Respostas do quiz inválidas'});
    if((answer===null)===(quizAnswers===null))return send(res,400,{error:'Preencha uma forma de resposta'});
    const result=await client.query('SELECT anna_classroom.submit_student_activity($1,$2,$3,$4,$5::integer[]) AS id',[userId,institutionId,data.assignment_id,answer,quizAnswers]);
    if(!result.rows[0]?.id)return send(res,409,{error:'Entrega indisponível, prazo encerrado ou resposta já recebida'});
    return send(res,201,{item:{id:result.rows[0].id}});
   }
   if(pathname==='/v1/teaching-assignments'){
    if(!UUID.test(String(data.class_id||''))||!UUID.test(String(data.teacher_id||''))||!validName(data.subject,100))return send(res,400,{error:'Turma, professor e disciplina obrigatórios'});
    const result=await client.query('SELECT anna_classroom.create_teacher_assignment($1,$2,$3,$4,$5) AS id',[userId,institutionId,data.class_id,data.teacher_id,data.subject.trim()]);
    if(!result.rows[0]?.id)return send(res,409,{error:'Vínculo já existente ou professor/turma sem autorização. Confira a lista e reative se necessário.'});
    return send(res,201,{item:{id:result.rows[0].id}});
   }
   if(pathname==='/v1/teaching-assignments/status'){
    if(!UUID.test(String(data.id||''))||typeof data.active!=='boolean')return send(res,400,{error:'Informe vínculo e situação'});
    const result=await client.query('SELECT anna_classroom.change_teacher_assignment($1,$2,$3,$4) AS ok',[userId,institutionId,data.id,data.active]);
    if(result.rows[0]?.ok!==true)return send(res,403,{error:'Vínculo inexistente ou não autorizado'});
    return send(res,200,{changed:true});
   }
   if(pathname==='/v1/eduplay/inspect'){
    const resource=await inspectEduplayResource(data.url,{authorization:req.headers.authorization,institutionId,fetcher:eduplayFetcher});
    // Return only metadata and no raw capability.
    return send(res,200,{resource:{kind:resource.kind,title:resource.title,version:resource.version,expiresAt:resource.expiresAt}});
   }
   if(pathname==='/v1/resources/share'){
    if(typeof data.lesson_id!=='string'||!UUID.test(data.lesson_id))return send(res,400,{error:'Selecione uma aula válida'});
    if(data.source==='eduplay'){
     if(typeof(data.instructions??'')!=='string'||(data.instructions||'').length>3000)return send(res,400,{error:'Orientações inválidas'});
     const dueAt=parseDeadline(data.due_at);
     const resource=await inspectEduplayResource(data.url,{authorization:req.headers.authorization,institutionId,fetcher:eduplayFetcher});
     const result=await linkEduplayResource(client,{institutionId,userId,lessonId:data.lesson_id,resource,instructions:(data.instructions||'').trim(),dueAt});
     return send(res,result.reused?200:201,{...result,origin:'eduplay',student_visible:result.item.student_visible});
    }
    if(!['labpc','projetos-escolares'].includes(data.source))return send(res,400,{error:'Origem da atividade inválida'});
    const grant=await client.query('SELECT anna_classroom.can_link_source($1::uuid,$2::uuid,$3::text) AS allowed',[userId,institutionId,data.source]);
    if(grant.rows[0]?.allowed!==true)return send(res,403,{error:'Módulo de origem não autorizado para esta instituição'});
    if(!validName(data.title,150)||typeof(data.instructions??'')!=='string'||(data.instructions||'').length>3000)return send(res,400,{error:'Título ou orientações inválidos'});
    let target;
    try{target=new URL(data.url)}catch{return send(res,400,{error:'Endereço da atividade inválido'})}
    const allowed={
     labpc:[['https://labpc.annaone.com.br','/'],['https://elisonborges.github.io','/labpc/']],
     'projetos-escolares':[['https://projetos.annaone.com.br','/'],['https://elisonborges.github.io','/annaone-projetos-escolares/']]
    };
    if(target.username||target.password||!allowed[data.source].some(([origin,prefix])=>target.origin===origin&&target.pathname.startsWith(prefix)))return send(res,400,{error:'Somente links oficiais do módulo de origem são permitidos'});
    if(target.href.length>1024)return send(res,400,{error:'Link longo demais'});
    const dueAt=parseDeadline(data.due_at);
    const result=await client.query(
     'INSERT INTO anna_classroom.assignments(institution_id,lesson_id,title,instructions,due_at,created_by,resource_source,resource_url) SELECT $1,$2,$3,$4,$5,$6,$7,$8 WHERE anna_classroom.can_access_lesson($6,$1,$2) RETURNING id,title,lesson_id,created_at',
     [institutionId,data.lesson_id,data.title.trim(),(data.instructions||'').trim(),dueAt,userId,data.source,target.href]
    );
    if(!result.rowCount)return send(res,403,{error:'Aula fora das suas atribuições'});
    return send(res,201,{item:result.rows[0],origin:data.source});
   }
   if(pathname==='/v1/eduplay/share'){
    if(typeof data.lesson_id!=='string'||!UUID.test(data.lesson_id))return send(res,400,{error:'Selecione uma aula válida'});
    const quiz=normalizeEduPlayQuiz(data.quiz);
    if(!quiz)return send(res,400,{error:'Quiz inválido: título, alternativas ou respostas fora dos limites'});
    if(typeof(data.instructions??'')!=='string'||(data.instructions||'').length>3000)return send(res,400,{error:'Instruções inválidas'});
    const dueAt=parseDeadline(data.due_at);
    const created=await client.query(
     'INSERT INTO anna_classroom.assignments (institution_id,lesson_id,title,instructions,due_at,created_by,eduplay_quiz) SELECT $1,$2,$3,$4,$5,$6,$7::jsonb WHERE anna_classroom.can_access_lesson($6,$1,$2) RETURNING id,title,lesson_id,created_at',
     [institutionId,data.lesson_id,quiz.title,(data.instructions||'').trim(),dueAt,userId,JSON.stringify(quiz)]
    );
    if(!created.rowCount)return send(res,403,{error:'Aula fora das suas atribuições'});
    return send(res,201,{item:created.rows[0],origin:'anna-eduplay'});
   }
   if(pathname==='/v1/enrollments'){
    if(typeof data.class_id!=='string'||!UUID.test(data.class_id)||typeof data.student_id!=='string'||!UUID.test(data.student_id))return send(res,400,{error:'Turma e aluno obrigatórios'});
    const created=await client.query('INSERT INTO anna_classroom.enrollments(institution_id,class_id,student_id) SELECT $1,$2,$3 WHERE anna_classroom.can_manage_institution($4,$1) RETURNING id,class_id,student_id,enrolled_at',[institutionId,data.class_id,data.student_id,userId]);
    if(!created.rowCount)return send(res,403,{error:'Acesso institucional revogado'});
    return send(res,201,{item:created.rows[0]});
   }
   if(pathname==='/v1/lessons'){
    if(typeof data.class_id!=='string'||!UUID.test(data.class_id)||!validName(data.title,150)||typeof(data.description??'')!=='string'||(data.description||'').length>3000)return send(res,400,{error:'Turma, título ou descrição inválidos'});
    const teacherAssignment=data.teaching_assignment_id??null;
    if(teacherAssignment!==null&&(typeof teacherAssignment!=='string'||!UUID.test(teacherAssignment)))return send(res,400,{error:'Atribuição docente inválida'});
    const created=await client.query('INSERT INTO anna_classroom.lessons(institution_id,class_id,title,description,created_by,teaching_assignment_id) SELECT $1,$2,$3,$4,$5,$6 WHERE anna_classroom.can_plan_lesson($5,$1,$2,$6) RETURNING id,class_id,title,description,teaching_assignment_id,created_at',[institutionId,data.class_id,data.title.trim(),(data.description||'').trim(),userId,teacherAssignment]);
    if(!created.rowCount)return send(res,403,{error:'Turma ou disciplina fora das suas atribuições'});
    return send(res,201,{item:created.rows[0]});
   }
   if(pathname==='/v1/assignments'){
    if(typeof data.lesson_id!=='string'||!UUID.test(data.lesson_id)||!validName(data.title,150)||typeof(data.instructions??'')!=='string'||(data.instructions||'').length>5000)return send(res,400,{error:'Aula, título ou instruções inválidos'});
    const dueAt=parseDeadline(data.due_at);
    const created=await client.query('INSERT INTO anna_classroom.assignments(institution_id,lesson_id,title,instructions,due_at,created_by) SELECT $1,$2,$3,$4,$5,$6 WHERE anna_classroom.can_access_lesson($6,$1,$2) RETURNING id,lesson_id,title,instructions,due_at,created_at',[institutionId,data.lesson_id,data.title.trim(),(data.instructions||'').trim(),dueAt,userId]);
    if(!created.rowCount)return send(res,403,{error:'Aula fora das suas atribuições'});
    return send(res,201,{item:created.rows[0]});
   }
   if(pathname==='/v1/classes'){
    if(!validName(data.name,120)||!Number.isInteger(data.school_year)||data.school_year<2020||data.school_year>2200)return send(res,400,{error:'Nome ou ano inválido'});
    const created=await client.query('INSERT INTO anna_classroom.classes(institution_id,name,school_year,created_by) SELECT $1,$2,$3,$4 WHERE anna_classroom.can_manage_institution($4,$1) RETURNING id,name,school_year,created_at',[institutionId,data.name.trim(),data.school_year,userId]);
    if(!created.rowCount)return send(res,403,{error:'Acesso institucional revogado'});
    return send(res,201,{item:created.rows[0]});
   }
   if(!validName(data.display_name,150))return send(res,400,{error:'Nome inválido'});
   const created=await client.query('INSERT INTO anna_classroom.students(institution_id,display_name) SELECT $1,$2 WHERE anna_classroom.can_manage_institution($3,$1) RETURNING id,display_name,created_at',[institutionId,data.display_name.trim(),userId]);
   if(!created.rowCount)return send(res,403,{error:'Acesso institucional revogado'});
    return send(res,201,{item:created.rows[0]});
  }finally{await client.release();}
 }catch(e){
  const status=e.status||(e.code==='23505'?409:(e.code==='23503'||e.code==='23514'||e.code==='23502'||['22007','22008','22P02'].includes(e.code))?400:500);
  // Não expor tokens, SQL, credenciais ou detalhes internos ao cliente.
  return send(res,status,{error:status===500?'Falha interna':status===409?'Registro já existente':status===400&&e.code==='23503'?'Referência não encontrada nesta instituição':status===400&&['23514','23502','22007','22008','22P02'].includes(e.code)?'Dados fora dos limites aceitos':e.message});
 }
}
} // createHandler: injeção exclusivamente para testes locais; produção usa configuração abaixo.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
const REQUIRED=['DATABASE_URL','NEON_AUTH_JWKS_URL','FRONTEND_ORIGIN'];
for(const name of REQUIRED)if(!process.env[name])throw new Error('Configuração ausente: '+name);
const allowedOrigins=new Set([new URL(process.env.FRONTEND_ORIGIN).origin,'https://anna-classroom.elisonborg.workers.dev','https://annaone.com.br']);
const port=Number(process.env.PORT||3000);
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:4,connectionTimeoutMillis:5000,ssl:{rejectUnauthorized:true}});
const jwksUrl=new URL(process.env.NEON_AUTH_JWKS_URL);
const jwks=createRemoteJWKSet(jwksUrl);
// Neon Managed Auth assina os JWTs com issuer igual à origem do endpoint.
// O audience não é garantido nesse fluxo; assinatura e issuer são obrigatórios.
const authIssuer=jwksUrl.origin;
const server=http.createServer(createHandler({pool,jwks,authIssuer,allowedOrigins}));
server.requestTimeout=15000;
server.listen(port,'0.0.0.0',()=>console.log('AnnA Classroom API pronta na porta '+port));
}

