'use strict';
// Resend transactional API. No third-party network destination can be chosen by the caller.
const endpoint='https://api.resend.com/emails';
const address=/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/;
function normalizeEmail(value){
 if(typeof value!=='string')return null;
 const s=value.trim().toLowerCase();return s.length<=254&&address.test(s)&&!s.includes('..')?s:null
}
function config(env=process.env){
 const key=env.RESEND_API_KEY||'',from=env.FLOW_REPORT_FROM||'';
 const sender=from.match(/<([^<>]+)>$/)?.[1]||from;
 const raw=env.FLOW_REPORT_PUBLIC_URL||'https://anna-flow-homologacao.onrender.com';
 let origin;try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)return null;origin=u.origin}catch{return null}
 if(typeof key!=='string'||key.length<12||!normalizeEmail(sender)||/[\r\n]/.test(from)||from.length>320)return null;
 return {key,from,origin}
}
const ready=()=>!!config();
function link(token,cfg=config()){
 if(!cfg||!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error('Relatório indisponível.');
 return cfg.origin+'/journey-report.html#'+token
}
async function deliver(kind,{email,id,code,token},options={}){
 const cfg=options.cfg||config();if(!cfg)throw Error('Provedor de e-mail não configurado.');
 const to=normalizeEmail(email);if(!to||!/^[a-f0-9-]{36}$/i.test(id)||!['verification','report'].includes(kind))throw Error('Solicitação inválida.');
 const verification=kind==='verification';
 if(verification&&!/^\d{8}$/.test(code))throw Error('Código inválido.');
 const subject=verification?'AnnA Flow · Verificação de e-mail':'AnnA Flow · Relatório administrativo';
 const text=verification?'Seu código de verificação é: '+code+'\n\nVálido por 10 minutos. Informe-o somente na página de acompanhamento que originou o pedido. Se você não solicitou, ignore esta mensagem.':'Acesse o relatório solicitado pelo link temporário abaixo. Não compartilhe este endereço.\n\n'+link(token,cfg)+'\n\nO relatório não acompanha o corpo deste e-mail.';
 const fetcher=options.fetcher||fetch;
 const r=await fetcher(endpoint,{method:'POST',headers:{Authorization:'Bearer '+cfg.key,'Content-Type':'application/json','Idempotency-Key':'anna-flow-'+kind+'/'+id},body:JSON.stringify({from:cfg.from,to:[to],subject,text}),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Provedor não confirmou o envio.');
 const result=await r.json();if(typeof result.id!=='string'||!result.id)throw Error('Provedor não confirmou o envio.');
 return true
}
module.exports={ready,config,normalizeEmail,link,deliver};
