import {validDiaryYear} from "./agenda-class-diary.js";
const reply=(b,s=200,c={})=>new Response(JSON.stringify(b),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...c}});
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const clean=(x,max)=>typeof x==="string"&&x.trim().length>0&&x.trim().length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
const formula=/^[\s\uFEFF]*[=+\-@]/u;
export const exportFields=["date","lessons","content","institution","year","grade","classroom","subject","teacher","skills","closure_revision","period_start","period_end","school_code","class_code","subject_code"];
export function validateExportTemplate(b){
 if(!b||!clean(b.name,100)||!clean(b.destination,100)||!["csv","json"].includes(b.format)||!["; ",",","\t",";"].includes(b.delimiter)||!["iso","br"].includes(b.date_format)||typeof b.bom!=="boolean"||!Array.isArray(b.columns)||b.columns.length<3||b.columns.length>exportFields.length)return null;
 const fields=new Set(),headers=new Set(),columns=[];
 for(const c of b.columns){if(!c||!exportFields.includes(c.field)||fields.has(c.field)||!clean(c.header,80)||formula.test(c.header)||["__proto__","constructor","prototype"].includes(c.header.trim().toLowerCase())||headers.has(c.header.trim().toLowerCase()))return null;fields.add(c.field);headers.add(c.header.trim().toLowerCase());columns.push({field:c.field,header:c.header.trim()});}
 if(!["date","lessons","content"].every(x=>fields.has(x)))return null;
 return {name:b.name.trim(),destination:b.destination.trim(),format:b.format,delimiter:b.delimiter==="; "?";":b.delimiter,date_format:b.date_format,bom:b.bom,columns};
}
export function validateCodes(b,config){
 const out={};
 for(const key of ["school_code","class_code","subject_code"]){
  if(config.columns.some(c=>c.field===key)){
   if(!clean(b?.[key],80)||formula.test(b[key]))return null;
   out[key]=b[key].trim();
  }
 }
 return out;
}
const dateValue=(v,format)=>{const s=String(v??"").slice(0,10);return format==="br"?s.split("-").reverse().join("/"):s};
const escapeCSV=(v)=>{let s=String(v??"");if(typeof v!=="number"&&formula.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
export function createExport(version,config,codes){
 const s=version?.snapshot,m=s?.metadata;
 if(version?.status!=="closed"||!m||!Array.isArray(s.entries)||s.entries.length>366)throw Error("Versão fechada inválida");
 const rows=s.entries.map(e=>{
  const values={date:dateValue(e.date,config.date_format),lessons:e.lessons,content:e.content,institution:m.institution,year:m.year,grade:m.grade,classroom:m.classroom,subject:m.subject,teacher:m.teacher,skills:[...new Set((e.curriculum_items||[]).flatMap(p=>(p.content?.skills||[]).map(h=>h.code)))].join("; "),closure_revision:version.revision,period_start:dateValue(m.start,config.date_format),period_end:dateValue(m.end,config.date_format),...codes};
  return Object.fromEntries(config.columns.map(c=>[c.header,values[c.field]??""]));
 });
 let file;
 if(config.format==="csv")file=(config.bom?"\uFEFF":"")+[config.columns.map(c=>escapeCSV(c.header)).join(config.delimiter),...rows.map(r=>config.columns.map(c=>escapeCSV(r[c.header])).join(config.delimiter))].join("\r\n")+"\r\n";
 else file=JSON.stringify({schema:"anna-diary-export/1",source:{closure_id:version.id,revision:version.revision,status:"closed",period_start:m.start,period_end:m.end},destination:config.destination,records:rows},null,2)+"\n";
 return {file,rows:rows.length};
}
export async function handleDiaryInteroperability(request,url,sql,{institution,user,manager},cors){
 if(!manager)return reply({error:"Acesso exclusivo à gestão institucional"},403,cors);
 const year=url.searchParams.get("year"),assignment=url.searchParams.get("assignment_id");
 if(!validDiaryYear(year)||assignment&&!uuid(assignment))return reply({error:"Ano ou atribuição inválida"},400,cors);
 if(assignment){const a=await sql`SELECT id FROM public.agenda_teaching_assignments WHERE id=${assignment}::uuid AND institution_id=${institution}::uuid AND academic_year=${Number(year)}`;if(!a.length)return reply({error:"Atribuição não autorizada"},403,cors);}
 if(request.method==="GET"){
  const templates=await sql`SELECT id,config,active,created_at FROM public.agenda_diary_export_templates WHERE institution_id=${institution}::uuid ORDER BY active DESC,created_at DESC,id LIMIT 100`;
  const closures=assignment?await sql`SELECT id,period_start,period_end,revision FROM public.agenda_diary_closures WHERE assignment_id=${assignment}::uuid AND status='closed' ORDER BY period_start,period_end`:[];
  const events=assignment?await sql`SELECT e.id,e.closure_id,e.closure_revision,e.template_snapshot->>'name' AS template_name,e.template_snapshot->>'destination' AS destination,e.template_snapshot->>'format' AS format,e.sha256,e.row_count,e.byte_count,e.created_at,e.actor_id,r.protocol,r.created_at AS declared_at FROM public.agenda_diary_export_events e LEFT JOIN public.agenda_diary_export_receipts r ON r.export_id=e.id WHERE e.institution_id=${institution}::uuid AND e.assignment_id=${assignment}::uuid ORDER BY e.created_at DESC,e.id LIMIT 100`:[];
  return reply({templates,closures,events,fields:exportFields},200,cors);
 }
 if(request.method!=="POST")return reply({error:"Método não permitido"},405,cors);
 const b=await request.json().catch(()=>null);
 if(b?.action==="template"){
  const config=validateExportTemplate(b.config);if(!config||b.confirmed!==true)return reply({error:"Modelo inválido; confira campos obrigatórios e autorização institucional"},400,cors);
  const rows=await sql`INSERT INTO public.agenda_diary_export_templates(institution_id,config,created_by) SELECT ${institution}::uuid,${JSON.stringify(config)}::jsonb,${user}::uuid WHERE (SELECT count(*) FROM public.agenda_diary_export_templates WHERE institution_id=${institution}::uuid AND active)=0 OR (SELECT count(*) FROM public.agenda_diary_export_templates WHERE institution_id=${institution}::uuid AND active)<40 RETURNING id`;
  return rows.length?reply({saved:true,id:rows[0].id},200,cors):reply({error:"Limite de 40 modelos ativos"},409,cors);
 }
 if(b?.action==="disable"){
  if(!uuid(b.template_id)||b.confirmed!==true)return reply({error:"Confirmação inválida"},400,cors);
  const rows=await sql`UPDATE public.agenda_diary_export_templates SET active=false,disabled_by=${user}::uuid,disabled_at=now() WHERE id=${b.template_id}::uuid AND institution_id=${institution}::uuid AND active RETURNING id`;
  return rows.length?reply({saved:true},200,cors):reply({error:"Modelo ativo não encontrado"},404,cors);
 }
 if(!assignment)return reply({error:"Selecione uma atribuição"},400,cors);
 if(b?.action==="declare"){
  if(!uuid(b.export_id)||b.confirmed!==true||!clean(b.protocol,160))return reply({error:"Confirme a entrega manual e informe referência/protocolo sem dados pessoais"},400,cors);
  const rows=await sql`INSERT INTO public.agenda_diary_export_receipts(export_id,actor_id,protocol) SELECT id,${user}::uuid,${b.protocol.trim()} FROM public.agenda_diary_export_events WHERE id=${b.export_id}::uuid AND institution_id=${institution}::uuid AND assignment_id=${assignment}::uuid ON CONFLICT(export_id) DO NOTHING RETURNING id`;
  return rows.length?reply({saved:true},200,cors):reply({error:"Emissão indisponível ou declaração já registrada"},409,cors);
 }
 if(b?.action==="export"){
  if(!uuid(b.template_id)||!uuid(b.closure_id)||!Number.isInteger(b.revision)||b.revision<1||b.confirmed!==true)return reply({error:"Confirme modelo, versão fechada e finalidade autorizada"},400,cors);
  const rows=await sql`SELECT c.id,c.revision,c.status,c.snapshot,t.config FROM public.agenda_diary_closures c JOIN public.agenda_teaching_assignments a ON a.id=c.assignment_id JOIN public.agenda_diary_export_templates t ON t.institution_id=a.institution_id WHERE c.id=${b.closure_id}::uuid AND c.assignment_id=${assignment}::uuid AND c.status='closed' AND c.revision=${b.revision} AND a.institution_id=${institution}::uuid AND a.academic_year=${Number(year)} AND t.id=${b.template_id}::uuid AND t.active`;
  if(!rows.length)return reply({error:"Versão fechada ou modelo ativo indisponível"},409,cors);
  const source=rows[0],config=source.config,codes=validateCodes(b.codes,config);
  if(!codes)return reply({error:"Preencha os códigos externos exigidos pelo modelo"},400,cors);
  const {file,rows:count}=createExport(source,config,codes),bytes=new TextEncoder().encode(file);
  if(bytes.length>10000000)return reply({error:"Arquivo superior a 10 MB; use período menor"},413,cors);
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
  const event=await sql`INSERT INTO public.agenda_diary_export_events(institution_id,assignment_id,closure_id,closure_revision,template_id,template_snapshot,sha256,row_count,byte_count,actor_id)
  SELECT ${institution}::uuid,c.assignment_id,c.id,c.revision,t.id,t.config||jsonb_build_object('external_codes',${JSON.stringify(codes)}::jsonb),${hash},${count},${bytes.length},${user}::uuid FROM public.agenda_diary_closures c JOIN public.agenda_teaching_assignments a ON a.id=c.assignment_id JOIN public.agenda_diary_export_templates t ON t.institution_id=a.institution_id WHERE c.id=${b.closure_id}::uuid AND c.assignment_id=${assignment}::uuid AND c.status='closed' AND c.revision=${b.revision} AND a.institution_id=${institution}::uuid AND t.id=${b.template_id}::uuid AND t.active RETURNING id,created_at`;
  if(!event.length)return reply({error:"Modelo ou fechamento mudou. Atualize antes de emitir."},409,cors);
  return reply({id:event[0].id,created_at:event[0].created_at,sha256:hash,row_count:count,format:config.format,filename:"anna-diario-"+event[0].id+"."+config.format,file},200,cors);
 }
 return reply({error:"Ação inválida"},400,cors);
}
