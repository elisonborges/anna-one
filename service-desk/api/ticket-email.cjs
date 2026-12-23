'use strict';
const {ticketEmail}=require('./ticket-email-template.cjs');
const DEFAULT_FROM='AnnA Service Desk <servicedesk@annaone.com.br>';
const DEFAULT_PORTAL='https://annaone.com.br/service-desk/';
function emailConfigured(config=process.env){return typeof config.RESEND_API_KEY==='string'&&config.RESEND_API_KEY.trim().length>0;}
async function deliver({to,message,config,idempotencyKey,fetcher=fetch,payload}){
 if(!emailConfigured(config))return {status:'not_configured'};
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to||''))return {status:'recipient_unavailable'};
 const sender=config.SD_EMAIL_FROM||DEFAULT_FROM;
 try{
  const response=await fetcher('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+config.RESEND_API_KEY,'Content-Type':'application/json',...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{})},body:payload||JSON.stringify({from:sender,to:[to],subject:message.subject,html:message.html,text:message.text}),signal:AbortSignal.timeout(7000)});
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
function buildLifecycleEmail({to,protocol,kind,title='',category='',publicMessage='',eventId,attempt=1,brandingOverride={},isTest=false,config=process.env}){
 const visual={...branding(config),...Object.fromEntries(Object.entries(brandingOverride||{}).filter(([k,v])=>['clientName','supportEmail','supportPhone','logoUrl','signature'].includes(k)&&typeof v==='string'))};
 const message=ticketEmail({protocol,title,category,lifecycle:kind,publicMessage,isTest,...visual});
 const body=JSON.stringify({from:config.SD_EMAIL_FROM||DEFAULT_FROM,to:[to],subject:message.subject,html:message.html,text:message.text,tags:[{name:'sd_event',value:eventId},{name:'sd_attempt',value:String(attempt)}]});
 return {message,payload:body,idempotencyKey:'sd-lifecycle-'+eventId+(attempt===1?'':'-'+attempt)};
}
async function sendLifecycleEmail(opts){
 const {to,config=process.env,fetcher=fetch}=opts;const built=buildLifecycleEmail(opts);
 return deliver({to,config,fetcher,...built});
}
module.exports={buildLifecycleEmail,sendLifecycleEmail,sendTicketConfirmation,sendEmailDiagnostic,emailConfigured,DEFAULT_FROM,DEFAULT_PORTAL};
