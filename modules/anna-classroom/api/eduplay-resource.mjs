import {createHash} from 'node:crypto';
const PATHS=new Map([['/interactive-games/','games'],['/mission-lab/','missions'],['/interactive-lessons/','lessons'],['/study-lab/','studies']]);
const LIVE='https://anna-eduplay-live.elisonborg.workers.dev';
const error=(message,status)=>Object.assign(new Error(message),{status});
export function parseEduplayResource(value){
 if(typeof value!=='string'||value.length>250)throw error('Informe um link revogável do EduPlay.',400);
 let u;try{u=new URL(value)}catch{throw error('Link EduPlay inválido.',400)}
 const kind=PATHS.get(u.pathname);
 if(u.origin!=='https://eduplay.annaone.com.br'||!kind||u.username||u.password||u.search||!/^#p=[a-f0-9]{64}$/.test(u.hash))throw error('Somente links revogáveis oficiais de jogos, missões, aulas ou estudo são aceitos.',400);
 return {url:u.href,kind,token:u.hash.slice(3)};
}
export async function inspectEduplayResource(value,{authorization,institutionId,fetcher=fetch,now=Date.now()}){
 const parsed=parseEduplayResource(value);let r;
 // Origin/host are fixed, no redirects, no learner identity or response data transferred.
 try{r=await fetcher(LIVE+'/'+parsed.kind+'/inspect',{method:'POST',headers:{Authorization:authorization,'Content-Type':'application/json'},body:JSON.stringify({organizationId:institutionId,token:parsed.token}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)})}catch{throw error('Não foi possível conferir a publicação no EduPlay. Tente novamente.',503)}
 if([401,403,404].includes(r.status))throw error('Publicação não autorizada, revogada, expirada ou indisponível nesta instituição.',403);
 if(!r.ok)throw error('EduPlay indisponível para validação. Tente novamente.',503);
 let data;try{data=await r.json()}catch{throw error('Resposta inválida do EduPlay.',503)}
 const id=createHash('sha256').update(parsed.token).digest('hex');
 if(data.kind!==parsed.kind||data.id!==id||typeof data.title!=='string'||!data.title.trim()||data.title.length>100||!Number.isSafeInteger(data.version)||data.version<1||!Number.isSafeInteger(data.expiresAt)||data.expiresAt<=now)throw error('Publicação inválida ou expirada.',403);
 return {url:parsed.url,kind:data.kind,title:data.title.trim(),version:data.version,expiresAt:data.expiresAt};
}
// No schema change: scoped transaction prevents duplicated assignment on uncertain retry.
export async function linkEduplayResource(client,{institutionId,userId,lessonId,resource,instructions,dueAt}){
 if(dueAt&&Date.parse(dueAt)>resource.expiresAt)throw error('O prazo da atividade não pode ultrapassar a validade do link EduPlay.',400);
 await client.query('BEGIN');
 try{
  const access=await client.query('SELECT anna_classroom.can_access_lesson($1,$2,$3) AS allowed',[userId,institutionId,lessonId]);
  if(access.rows[0]?.allowed!==true)throw error('Aula fora das suas atribuições',403);
  // Lock derived from a digest, not a raw capability; wait only within this transaction.
  const lock=createHash('sha256').update(JSON.stringify([institutionId,lessonId,resource.url])).digest('hex');
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[lock]);
  const prior=await client.query("SELECT id,title,lesson_id,created_at,instructions,due_at,student_visible FROM anna_classroom.assignments WHERE institution_id=$1 AND lesson_id=$2 AND resource_source='eduplay' AND resource_url=$3 AND anna_classroom.can_access_lesson($4,$1,$2) ORDER BY created_at LIMIT 1",[institutionId,lessonId,resource.url,userId]);
  if(prior.rowCount){
   const p=prior.rows[0],existingDue=p.due_at?new Date(p.due_at).toISOString():null;
   if(p.instructions!==instructions||existingDue!==dueAt)throw error('Este link já foi vinculado à aula com orientações ou prazo diferentes.',409);
   await client.query('COMMIT');return {item:{id:p.id,title:p.title,lesson_id:p.lesson_id,created_at:p.created_at,student_visible:p.student_visible},reused:true};
  }
  const created=await client.query("INSERT INTO anna_classroom.assignments(institution_id,lesson_id,title,instructions,due_at,created_by,resource_source,resource_url) SELECT $1,$2,$3,$4,$5,$6,'eduplay',$7 WHERE anna_classroom.can_access_lesson($6,$1,$2) RETURNING id,title,lesson_id,created_at,student_visible",[institutionId,lessonId,resource.title,instructions,dueAt,userId,resource.url]);
  if(!created.rowCount)throw error('Aula fora das suas atribuições',403);
  await client.query('COMMIT');return {item:created.rows[0],reused:false};
 }catch(e){await client.query('ROLLBACK');throw e}
}
