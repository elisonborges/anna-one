import {validDiaryYear,diaryToday} from "./agenda-class-diary.js";
const reply=(b,s=200,c={})=>new Response(JSON.stringify(b),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...c}});
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export function closureBounds(y,mode,index){
 const months={monthly:1,bimonthly:2,semester:6,annual:12}[mode],n=Number(index),year=Number(y);
 if(!validDiaryYear(String(y))||!months||!Number.isInteger(n)||n<1||n>12/months)return null;
 return {lo:new Date(Date.UTC(year,(n-1)*months,1)).toISOString().slice(0,10),hi:new Date(Date.UTC(year,n*months,0)).toISOString().slice(0,10)};
}
export async function handleDiaryClosure(request,url,sql,{institution,user,manager,teacher},cors,clock){
 if(!manager&&!teacher)return reply({error:"Acesso restrito à gestão e docentes"},403,cors);
 const year=url.searchParams.get("year"),assignment=url.searchParams.get("assignment_id");
 if(!validDiaryYear(year)||!uuid(assignment))return reply({error:"Informe ano e atribuição válidos"},400,cors);
 const authorized=await sql`SELECT id,teacher_user_id FROM public.agenda_teaching_assignments WHERE id=${assignment}::uuid AND institution_id=${institution}::uuid AND academic_year=${Number(year)} AND (${manager} OR teacher_user_id=${user}::uuid)`;
 if(!authorized.length)return reply({error:"Atribuição não autorizada"},403,cors);
 const today=diaryToday(clock),can_submit=authorized[0].teacher_user_id===user;
 const bounds=closureBounds(year,url.searchParams.get("mode"),url.searchParams.get("index"));
 if(!bounds)return reply({error:"Período inválido"},400,cors);
 const {lo,hi}=bounds;
 if(request.method==="GET"){
  const records=await sql`SELECT id,period_start,period_end,status,revision,updated_at FROM public.agenda_diary_closures WHERE assignment_id=${assignment}::uuid ORDER BY period_start,period_end`;
  const existing=await sql`SELECT * FROM public.agenda_diary_closures WHERE assignment_id=${assignment}::uuid AND period_start=${lo}::date AND period_end=${hi}::date`;
  const c=existing[0]??null,history=c?await sql`SELECT id,action,note,created_at,actor_id,version->>'revision' AS revision,version->>'status' AS status FROM public.agenda_diary_closure_history WHERE closure_id=${c.id}::uuid ORDER BY created_at DESC,id`:[];
  const versionId=url.searchParams.get("version_id");
  if(versionId){
   if(!c||!uuid(versionId))return reply({error:"Versão indisponível"},404,cors);
   const versions=await sql`SELECT id,action,note,created_at,actor_id,version FROM public.agenda_diary_closure_history WHERE id=${versionId}::uuid AND closure_id=${c.id}::uuid`;
   return versions.length?reply({history_version:versions[0]},200,cors):reply({error:"Versão indisponível"},404,cors);
  }
  const preview=(c&&["submitted","closed"].includes(c.status))?c.snapshot:(await sql`SELECT public.agenda_diary_snapshot(${assignment}::uuid,${lo}::date,${hi}::date,${today}::date) AS snapshot`)[0].snapshot;
  return reply({manager,can_submit,today,bounds,records,closure:c,history,preview},200,cors);
 }
 if(request.method!=="POST")return reply({error:"Método não permitido"},405,cors);
 const b=await request.json().catch(()=>null);
 if(!b||!["submit","close","return","reopen"].includes(b.action)||b.confirmed!==true||typeof (b.note??"")!=="string"||(b.note??"").trim().length>2000)return reply({error:"Ação ou confirmação inválida"},400,cors);
 const rows=await sql`SELECT public.agenda_diary_transition(${institution}::uuid,${assignment}::uuid,${user}::uuid,${manager},${lo}::date,${hi}::date,${today}::date,${b.action},${(b.note??"").trim()}) AS result`;
 const result=rows[0].result;return reply(result,result.status??200,cors);
}
