/* AnnA One — feedback link. No collection; only opens a user-chosen link. */
(()=>{'use strict';
if(window.__annaFeedbackLink||location.pathname.endsWith('/feedback.html'))return;
window.__annaFeedbackLink=true;
const known=new Set(['portal','master','administracao','core','logs-e-auditoria','health-monitor','analytics','connect','business','storage','encurtador','virtual','labmanager','inventario','service-desk','labpc','programacao','robotica','projetos-maker','projetos-escolares','eduplay','eduos-lite','turmas-e-alunos','avaliacoes','e-books','chat-em-sala','agenda','anna-flow','nexus','mensagens','anna-recepcao','anna-display','guia','anna-media-network','anna-meet','teamhub','anna-tv','smartcart','barber','commerce','food','auto','dispositivos','deploy','visitantes','monitoramento','relatorios','indicadores','nuvem','usuarios','seguranca','personalizacao','outro']);
const alias={inventory:'inventario',reception:'anna-recepcao',classroom:'turmas-e-alunos',flow:'anna-flow',display:'anna-display',meet:'anna-meet',tv:'anna-tv','gestao-comercial':'commerce','anna-gestao-comercial':'commerce','anna-inventory':'inventario','anna-barber':'barber','anna-food':'food','anna-auto':'auto','anna-classroom':'turmas-e-alunos','anna-agenda':'agenda','anna-analytics':'analytics','anna-business':'business','anna-nexus':'nexus','anna-virtual':'virtual','anna-virtual-teste':'virtual','anna-connect':'connect','anna-storage':'storage','anna-smartcart':'smartcart','anna-guia':'guia','anna-eduplay':'eduplay','anna-labpc':'labpc',projetos:'projetos-escolares','anna-one-auditoria':'logs-e-auditoria','annaone-health-monitor':'health-monitor'};
const norm=v=>alias[v]||v;
const host=location.hostname.toLowerCase(),parts=location.pathname.toLowerCase().split('/').filter(Boolean);
function detect(){
 if(location.protocol==='https:'&&host.endsWith('.annaone.com.br')){const h=norm(host.split('.')[0]);if(known.has(h))return h}
 if(location.protocol==='https:'&&host.endsWith('.elisonborg.workers.dev')){const h=norm(host.split('.')[0]);if(known.has(h))return h}
 if(location.protocol==='https:'&&['annaone.com.br','www.annaone.com.br','elisonborges.github.io'].includes(host)){
  if(parts.includes('modulo-preview.html')){const v=norm(new URLSearchParams(location.search).get('modulo')||'');if(known.has(v))return v}
  for(const p of parts){let v=norm(p.replace(/\.html$/,'').replace(/-(?:acesso|apresentacao)$/,''));if(known.has(v))return v;
   if(p==='admin-master-preview.html'||p==='gestao-acessos-por-login.html'||p==='gestao-usuarios.html')return 'master';if(p==='auditoria-institucional.html')return 'logs-e-auditoria';
  }return 'portal';
 }return null;
}
function mount(){const id=detect();if(!id||document.querySelector('[data-anna-feedback]'))return;
 // Pure playback, quiz or kiosk screens keep their presentation pristine.
 if(parts.some(p=>['player','telão','telao','tv-publica','display','room','sala','quiz','play','participante'].includes(p))&&['anna-display','anna-tv','anna-meet','eduplay','anna-flow','anna-recepcao'].includes(id))return;
 const candidates=[...document.querySelectorAll('footer')].filter(x=>!x.closest('[hidden],dialog')&&!x.hidden);
 const footer=candidates[candidates.length-1],panel=document.querySelector('#anna-virtual-floating-panel .av-content');
 if(!footer&&!panel)return;
 const a=document.createElement('a');a.href='https://annaone.com.br/app/feedback.html?modulo='+encodeURIComponent(id);a.textContent='Sugestões e erros';a.setAttribute('data-anna-feedback',id);a.target='_blank';a.rel='noopener noreferrer';a.style.cssText='display:inline-block;margin:6px 8px;color:inherit;text-decoration:underline;text-underline-offset:2px;font-weight:600;font-size:12px;line-height:1.4;';(footer||panel).append(a);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
