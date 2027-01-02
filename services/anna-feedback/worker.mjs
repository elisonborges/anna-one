// Candidate isolated Worker. Direct email is OFF unless all controls and free-volume approval exist.
// Cloudflare Turnstile token is verified independently; source is a module code, never arbitrary URL.
import {MODULES,validModule,formData,subject,reportText,validateFiles,MAX_TOTAL} from '../../assets/anna-feedback-config.mjs';
const ORIGIN='https://annaone.com.br',RECIPIENT='feedback@annaone.com.br',BODY_LIMIT=7.4*1024*1024;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const reply=(data,status=200,origin=false)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...(origin?{'Access-Control-Allow-Origin':ORIGIN,'Vary':'Origin'}:{})}});
const enabled=e=>e.FEEDBACK_DIRECT_ENABLED==='true'&&e.FEEDBACK_FREE_VOLUME_APPROVED==='true'&&!!e.TURNSTILE_SECRET&&!!e.RESEND_API_KEY&&e.FEEDBACK_FROM==='AnnA One <feedback@annaone.com.br>'&&!!e.FEEDBACK_RATE?.limit&&!!e.FEEDBACK_QUOTA;
async function body(req){if(req.headers.get('Content-Type')?.split(';')[0]!=='application/json')throw Error('format');const reader=req.body?.getReader();if(!reader)throw Error('body');let n=0,s='',d=new TextDecoder('utf-8',{fatal:true});try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>BODY_LIMIT){await reader.cancel();throw Error('limit')}s+=d.decode(value,{stream:true})}s+=d.decode()}finally{reader.releaseLock()}return JSON.parse(s)}
function exact(d,fields){return d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).sort().join(',')===fields.split(',').sort().join(',')}
function decode(s){if(typeof s!=='string'||s.length>4*1024*1024+4||!/^[A-Za-z0-9+/]*={0,2}$/.test(s))throw Error('invalid');const bytes=Uint8Array.from(atob(s),x=>x.charCodeAt(0));return bytes}
function encode(bytes){let out='';for(let i=0;i<bytes.length;i+=0x6000)out+=String.fromCharCode(...bytes.subarray(i,i+0x6000));return btoa(out)}
export function makeFeedback({fetcher=fetch}={}){
 return {async fetch(req,env){const url=new URL(req.url),origin=req.headers.get('Origin')===ORIGIN;try{
 if(url.pathname==='/health'&&req.method==='GET')return reply({service:'anna-feedback',direct:enabled(env),mode:enabled(env)?'form':'email-draft'},200,origin);
 if(url.pathname!=='/v1/feedback')return reply({error:'Rota indisponível.'},404,origin);
 if(!origin)return reply({error:'Origem não autorizada.'},403);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin','Cache-Control':'no-store'}});
 if(!enabled(env))return reply({error:'Envio direto indisponível. Use o rascunho por e-mail.'},503,true);
 if(req.method!=='POST')return reply({error:'Método inválido.'},405,true);
 const ip=req.headers.get('CF-Connecting-IP');if(!ip||ip.length>64||!(await env.FEEDBACK_RATE.limit({key:ip})).success)return reply({error:'Aguarde antes de enviar novamente.'},429,true);
 let d;try{d=await body(req)}catch{return reply({error:'Relato inválido ou grande demais.'},400,true)}
 if(!exact(d,'requestId,module,type,title,description,contact,privacy,attachments,challenge')||!uuid.test(d.requestId)||typeof d.module!=='string'||!Object.hasOwn(MODULES,d.module)||typeof d.challenge!=='string'||d.challenge.length<1||d.challenge.length>2048||!Array.isArray(d.attachments)||d.attachments.length>3||typeof d.title!=='string'||d.title.length>100||typeof d.description!=='string'||d.description.length>1800||typeof d.contact!=='string'||d.contact.length>254)return reply({error:'Confira os campos.'},400,true);
 let report,files;try{report={...formData(d),privacy:true};const entries=d.attachments.map(a=>{if(!exact(a,'name,content')||typeof a.name!=='string'||a.name.length>120)throw Error();return new File([decode(a.content)],a.name)});files=await validateFiles(entries)}catch{return reply({error:'Confira o relato e os anexos permitidos.'},400,true)}
 if(files.reduce((n,f)=>n+f.bytes.length,0)>MAX_TOTAL)return reply({error:'Limite de anexos excedido.'},413,true);
 const verification=await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:env.TURNSTILE_SECRET,response:d.challenge}),signal:AbortSignal.timeout(8000),redirect:'error'});
 if(!verification.ok)return reply({error:'Validação indisponível.'},503,true);
 const v=await verification.json();if(v.success!==true||v.hostname!=='annaone.com.br'||v.action!=='feedback')return reply({error:'Confirme a verificação de segurança.'},403,true);
 const day=new Date().toISOString().slice(0,10),quota=env.FEEDBACK_QUOTA.get(env.FEEDBACK_QUOTA.idFromName(day));
 const reserved=await quota.fetch(new Request('https://quota.internal/reserve',{method:'POST',body:JSON.stringify({requestId:d.requestId})}));if(reserved.status!==201)return reply({error:reserved.status===409?'Solicitação já processada ou em revisão. Não reenvie automaticamente.':'Limite de envio atingido. Use o e-mail.'},reserved.status===409?409:429,true);
 const mail={from:env.FEEDBACK_FROM,to:[RECIPIENT],subject:subject(report),text:reportText(report)+'\r\nProtocolo: '+d.requestId,attachments:files.map(f=>({filename:f.name,content:encode(f.bytes)}))};
 const response=await fetcher('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'anna-feedback/'+d.requestId},body:JSON.stringify(mail),signal:AbortSignal.timeout(12000),redirect:'error'});
 if(!response.ok)return reply({error:'Envio não confirmado. Não tente repetir automaticamente.'},503,true);
 const result=await response.json();if(typeof result.id!=='string'||!result.id)return reply({error:'Envio não confirmado.'},503,true);
 return reply({accepted:true,reference:d.requestId},202,true);
 }catch{return reply({error:'Envio não confirmado. Nenhum envio automático será repetido.'},503,origin)}}}
}
export class FeedbackQuota {
 constructor(state){this.state=state}
 async fetch(req){try{if(req.method!=='POST'||new URL(req.url).pathname!=='/reserve')return new Response(null,{status:404});const {requestId}=await req.json();if(!uuid.test(requestId))return new Response(null,{status:400});const status=await this.state.storage.transaction(async tx=>{if(await tx.get('request:'+requestId))return 409;const n=await tx.get('count')||0;if(n>=15)return 429;await tx.put('count',n+1);await tx.put('request:'+requestId,true);return 201});if(status===201)await this.state.storage.setAlarm(Date.now()+48*60*60*1000);return new Response(null,{status})}catch{return new Response(null,{status:503})}}
 async alarm(){await this.state.storage.deleteAll()}
}
export default makeFeedback();
