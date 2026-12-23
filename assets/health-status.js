(()=>{'use strict';
const root=document.getElementById('anna-health-services');if(!root)return;
const modules=[['agenda_portal','Agenda'],['labpc_portal','LabPC'],['service_desk_portal','Service Desk'],['eduplay_portal','EduPlay'],['anna_flow_public','Flow'],['anna_one','AnnA One'],['projetos_escolares','Projetos'],['agenda_educacional','Agenda Edu.'],['neon_agenda','Neon Agenda']];
const url='https://tnvghprwltbziivlxeod.supabase.co/rest/v1/health_monitor_public_status?select=service_code,healthy,checked_at';
const key='sb_publishable_yI9_7tD4RwGrjolPjiq9vg_oSGpxxFR';
// Keep public display freshness aligned with Connect and the operational overview (60 min).
// This is not a change to configurable Master alert policies.
const FRESH_MS=60*60*1000;
const sampleTime=row=>typeof row?.checked_at==='string'?Date.parse(row.checked_at):NaN;
function status(row){
 const time=sampleTime(row),age=Date.now()-time;
 if(!Number.isFinite(time)||age<0)return {state:'unknown',label:'Sem dados',time:null};
 if(age>FRESH_MS)return {state:'unknown',label:'Desatualizado',time};
 if(row.healthy===true)return {state:'ok',label:'OK',time};
 if(row.healthy===false)return {state:'down',label:'Falha',time};
 return {state:'unknown',label:'Sem dados',time};
}
function item(code,label,byCode){
 const row=byCode.get(code),signal=status(row),box=document.createElement('div'),dot=document.createElement('span'),copy=document.createElement('span'),name=document.createElement('strong'),desc=document.createElement('small');
 box.className='anna-health-service';box.dataset.state=signal.state;
 dot.className='anna-health-dot';dot.setAttribute('aria-hidden','true');
 name.textContent=label;desc.textContent=signal.label;
 copy.append(name,desc);box.append(dot,copy);
 box.setAttribute('aria-label',label+': '+desc.textContent);
 if(signal.time!==null){
  const date=new Date(signal.time),stamp=document.createElement('time');
  stamp.dateTime=date.toISOString();
  const full=date.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
  stamp.textContent=date.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit',timeZone:'America/Sao_Paulo'})+' '+date.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'});
  box.title='Última verificação: '+full;stamp.setAttribute('aria-label',box.title);copy.append(stamp);box.setAttribute('aria-label',label+': '+signal.label+' · '+box.title);
 }
 return box;
}
let lastRows=[],generation=0;
function render(rows){
 const byCode=new Map(rows.filter(x=>x&&typeof x.service_code==='string').map(x=>[x.service_code,x]));
 root.replaceChildren();
 for(const [code,name] of modules)root.append(item(code,name,byCode));

}
async function load(){
 const seq=++generation;
 try{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
  let response;try{response=await fetch(url,{headers:{apikey:key},signal:controller.signal,cache:'no-store'});}finally{clearTimeout(timer);}
  if(!response.ok)throw Error('HTTP '+response.status);
  const rows=await response.json();if(!Array.isArray(rows))throw Error('Formato inválido');if(seq===generation){lastRows=rows;render(lastRows);}
 }catch(_){if(seq===generation){lastRows=[];render(lastRows);}}
}
load();document.addEventListener('visibilitychange',()=>{if(!document.hidden){render(lastRows);load()}});setInterval(()=>{if(!document.hidden)render(lastRows)},60000);setInterval(()=>{if(!document.hidden)load()},300000);
})();