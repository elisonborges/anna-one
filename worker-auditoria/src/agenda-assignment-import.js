const field=(x,min,max)=>typeof x==="string"&&x.trim().length>=min&&x.trim().length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
export function normalizeAssignmentRows(rows){
 if(!Array.isArray(rows)||rows.length<1||rows.length>500)return null;
 const seen=new Set(),out=[];
 for(const [i,r] of rows.entries()){
  if(!r||!field(r.email,3,254)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim())||!Number.isInteger(r.academic_year)||r.academic_year<2027||r.academic_year>2100||!field(r.grade,1,80)||!field(r.classroom,1,80)||!field(r.subject,1,120))return null;
  const x={line:i+2,email:r.email.trim().toLowerCase(),academic_year:r.academic_year,grade:r.grade.trim(),classroom:r.classroom.trim(),subject:r.subject.trim()};
  const key=JSON.stringify([x.email,x.academic_year,x.grade.toLowerCase(),x.classroom.toLowerCase(),x.subject.toLowerCase()]);if(seen.has(key))return null;seen.add(key);out.push(x);
 }return out;
}
export async function handleAssignmentImport(request,sql,{institution,user,manager},cors){
 const reply=(b,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...cors}});
 if(!manager)return reply({error:"Acesso restrito à coordenação"},403);
 if(request.method!=="POST")return reply({error:"Método não permitido"},405);
 let b;try{const raw=await request.text();if(raw.length>1000000)return reply({error:"Lote muito grande"},413);b=JSON.parse(raw)}catch{return reply({error:"JSON inválido"},400)}
 const rows=normalizeAssignmentRows(b?.rows),apply=b?.action==="import";
 if(!rows||!["preview","import"].includes(b?.action)||apply&&(b.confirmed!==true||!Array.isArray(b.snapshot)||b.snapshot.length!==rows.length))return reply({error:"Informe de 1 a 500 atribuições únicas, ano 2027 a 2100, todos os campos e confirmação da prévia."},400);
 try{
 const result=(await sql`SELECT public.agenda_assignment_import(${institution}::uuid,${user}::uuid,${JSON.stringify(rows)}::jsonb,${apply},${apply?JSON.stringify(b.snapshot):null}::jsonb) AS result`)[0]?.result;
 if(result?.ok)return reply(result,apply?201:200);
 const errors={invalid:[400,"Lote inválido"],forbidden:[403,"Instituição ou Agenda não autorizada"],stale:[409,"As atribuições ou vínculos mudaram. Faça nova conferência."],blocked:[409,"Corrija todas as atribuições bloqueadas antes de importar."]};
 const [code,msg]=errors[result?.error]||[503,"Operação indisponível"];return reply({error:msg},code);
 }catch(e){if(["P7512","23505"].includes(e?.code))return reply({error:"Atribuição concorrente. Faça nova conferência."},409);console.error("assignment import",e?.code||"error");return reply({error:"Operação indisponível"},503)}
}
