import {agendaEmailSender} from "./agenda-email-sender.js";
import {currentAgendaMailRecipient} from "./agenda-mail-access.js";
import { neon } from "@neondatabase/serverless";
export async function runAgendaDistribution(env,sqlFactory=neon){
 if(env.AGENDA_DISTRIBUTION_ENABLED!=="true"||!env.DATABASE_URL||!env.RESEND_API_KEY||!agendaEmailSender(env))return;
 const sql=sqlFactory(env.DATABASE_URL);
 await sql`UPDATE public.agenda_distribution SET status='failed',error='Resultado incerto; conferir no Resend antes de reenviar',attempts=3 WHERE status='sending' AND attempted_at<now()-interval '30 minutes'`;
 // Claim only due pending records. Validate authorization again immediately before dispatch.
 const rows=await sql`WITH picked AS (SELECT q.id FROM public.agenda_distribution q WHERE q.status='pending' AND q.scheduled_at<=now() AND q.attempts<3 ORDER BY q.scheduled_at LIMIT 10 FOR UPDATE OF q SKIP LOCKED),
 claimed AS (UPDATE public.agenda_distribution q SET status='sending',attempts=attempts+1,attempted_at=now() FROM picked p WHERE q.id=p.id RETURNING q.id,q.institution_id,q.recipient_id,q.document_id) SELECT * FROM claimed`;
 for(const row of rows){
  try{
   const documents=await sql`SELECT content FROM public.agenda_communications_central WHERE id=${row.document_id}::uuid AND institution_id=${row.institution_id}::uuid AND status='approved'`;
   const email=await currentAgendaMailRecipient(sql,row.institution_id,row.recipient_id);
   if(!documents.length||!email){
    await sql`UPDATE public.agenda_distribution SET status='failed',error='Documento indisponível ou acesso à Agenda revogado; envio bloqueado' WHERE id=${row.id}::uuid AND status='sending'`;continue;
   }
   const f=documents[0].content.fields;
   const response=await fetch("https://api.resend.com/emails",{method:"POST",redirect:"manual",headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"agenda-distribution-"+row.id},body:JSON.stringify({from:agendaEmailSender(env),to:[email],subject:"AnnA Agenda — "+f.titulo,text:[f.escola,f.tipo,f.titulo,f.texto,f.eventos,f.assinatura,f.cargo].filter(Boolean).join("\n\n")})});
   if(response.ok){
    const accepted=await response.json();if(typeof accepted?.id!=="string"||!accepted.id)throw Error("missing_provider_receipt");
    await sql`UPDATE public.agenda_distribution SET status='sent',sent_at=now(),error=NULL WHERE id=${row.id}::uuid AND status='sending'`;
   }
   else await sql`UPDATE public.agenda_distribution SET status='failed',error=${"HTTP "+response.status} WHERE id=${row.id}::uuid AND status='sending'`;
  }catch{await sql`UPDATE public.agenda_distribution SET status='failed',attempts=3,error='Resultado incerto; conferir no Resend' WHERE id=${row.id}::uuid AND status='sending'`;}
 }
}
