'use strict';
const {ticketEmail}=require('./ticket-email-template.cjs');
const DEFAULT_FROM='AnnA Service Desk <servicedesk@annaone.com.br>';
const DEFAULT_PORTAL='https://annaone.com.br/service-desk/';
function emailConfigured(config=process.env){return typeof config.RESEND_API_KEY==='string'&&config.RESEND_API_KEY.trim().length>0;}
async function deliver({to,message,config,idempotencyKey,fetcher=fetch}){
 if(!emailConfigured(config))return {status:'not_configured'};
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to||''))return {status:'recipient_unavailable'};
 const sender=config.SD_EMAIL_FROM||DEFAULT_FROM;
 try{
  const response=await fetcher('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+config.RESEND_API_KEY,'Content-Type':'application/json',...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{})},body:JSON.stringify({from:sender,to:[to],subject:message.subject,html:message.html,text:message.text}),signal:AbortSignal.timeout(7000)});
  if(!response.ok)return {status:'failed'};
  const result=await response.json().catch(()=>({}));return {status:'sent',...(typeof result.id==='string'&&/^[0-9a-f-]{36}$/i.test(result.id)?{message_id:result.id}:{})};
 }catch(_){return {status:'failed'};}
}
function branding(config){return {clientName:config.SD_CLIENT_NAME||'AnnA One',supportEmail:config.SD_SUPPORT_EMAIL||'',supportPhone:config.SD_SUPPORT_PHONE||'',logoUrl:config.SD_LOGO_URL||'',signature:config.SD_EMAIL_SIGNATURE||'Equipe AnnA Service Desk',portalUrl:config.SD_PORTAL_URL||DEFAULT_PORTAL};}
async function sendTicketConfirmation({to,protocol,title,category='',subcategory='',description='',config=process.env,fetcher=fetch}){
 const message=ticketEmail({protocol,title,category,subcategory,description,...branding(config)});
 return deliver({to,message,config,fetcher});
}
async function sendEmailDiagnostic(principal,config=process.env,fetcher=fetch,clock=()=>new Date()){
 // Endpoint is restricted to the verified central Master; no custom recipient, title, or body.
 if(principal?.status!==200||principal.master!==true||!(/^[0-9a-f-]{36}$/i.test(principal.centralId||'')))return {status:'forbidden'};
 const day=clock().toISOString().slice(0,10);
 const message=ticketEmail({protocol:'TESTE-EMAIL',title:'Teste de configuração do remetente',category:'Homologação',description:'Mensagem de teste solicitada pelo administrador Master. Nenhum chamado novo foi criado.',diagnostic:true,...branding(config)});
 return deliver({to:principal.email,message,config,fetcher,idempotencyKey:'sd-email-test-'+principal.centralId+'-'+day});
}
async function sendLifecycleEmail({to,protocol,kind,title='',category='',publicMessage='',eventId,config=process.env,fetcher=fetch}){
 const message=ticketEmail({protocol,title,category,lifecycle:kind,publicMessage,...branding(config)});
 return deliver({to,message,config,fetcher,idempotencyKey:'sd-lifecycle-'+eventId});
}
module.exports={sendLifecycleEmail,sendTicketConfirmation,sendEmailDiagnostic,emailConfigured,DEFAULT_FROM,DEFAULT_PORTAL};
