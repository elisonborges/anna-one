(()=>{'use strict';const $=id=>document.getElementById(id);let services=[],epoch=0;const note=s=>$('status').textContent=s;
async function api(path,body){const headers={'Content-Type':'application/json'};try{const t=JSON.parse(sessionStorage.getItem('flowProductionSession')||'null')?.token;if(t)headers.Authorization='Bearer '+t}catch{}const r=await fetch('/api/reception'+path,{method:body?'POST':'GET',headers,cache:'no-store',body:body?JSON.stringify(body):undefined});const j=await r.json();if(!r.ok)throw Error(j.error||'Consulta indisponível');return j}
function fill(id,list){$(id).replaceChildren(...list.map(x=>new Option(x.name,x.id)))}
function show(){const p=services.find(s=>String(s.id)===$('service').value);$('save').disabled=!p;if(!p)return;$('nameMode').value=p.name_mode;$('documentMode').value=p.document_mode;$('triage').checked=p.triage_enabled}
async function catalog(){const n=++epoch;$('save').disabled=true;const unit=$('unit').value;if(!unit)return;const j=await api('?unit='+encodeURIComponent(unit));if(n!==epoch)return;services=j.services;fill('service',services);show();note('Selecione um serviço e configure os campos necessários.')}
$('unit').onchange=()=>catalog().catch(e=>note(e.message));$('service').onchange=show;
$('nameMode').onchange=()=>{if($('nameMode').value==='off')$('documentMode').value='off'};
$('save').onclick=async()=>{const unit=$('unit').value,service=$('service').value;if(!unit||!service)return;$('save').disabled=true;try{const j=await api('?unit='+encodeURIComponent(unit)+'&service='+encodeURIComponent(service),{name_mode:$('nameMode').value,document_mode:$('documentMode').value,triage_enabled:$('triage').checked});const p=services.find(s=>String(s.id)===service);if(p)Object.assign(p,j.policy);note('Política salva. A próxima emissão respeitará a configuração.')}catch(e){note(e.message)}finally{$('save').disabled=false}};
(async()=>{try{const j=await api('');fill('unit',j.units);await catalog()}catch(e){note(e.message)}})();
})();
