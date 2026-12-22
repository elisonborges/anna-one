(()=>{'use strict';
const $=id=>document.getElementById(id),core=window.FlowContingency,key='annaFlowContingencyV1',note=s=>$('status').textContent=s;
let credential='',fingerprint='',catalog=null,busy=false,cacheReady=false;
function read(){const raw=localStorage.getItem(key);return raw?JSON.parse(raw):null}
function save(b){localStorage.setItem(key,JSON.stringify(b))}
const now=()=>new Date(),fmt=x=>x?new Date(x).toLocaleString('pt-BR'):'—';
function device(){try{return JSON.parse(localStorage.getItem('annaFlowDevice')||'null')}catch{return null}}
async function api(body){const current=device();if(current?.credential!==credential)throw Error('Equipamento mudou. Preserve o lote e procure a administração.');const r=await fetch('/api/contingency-device',{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Flow-Device':credential},cache:'no-store',body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});const x=await r.json();if(!r.ok)throw Error(x.error||'Sem conexão');return x}
function own(b){if(b&&b.fingerprint!==fingerprint)throw Error('Lote pertence a outro vínculo. Procure a administração sem apagar os dados.');return b}
function receipt(g,b){$('paper').hidden=false;$('paperInstitution').textContent=[b.institution,b.unitName].filter(Boolean).join(' · ');$('paperCode').textContent=g.code;$('paperService').textContent=g.service_name+' · '+g.priority;$('paperTime').textContent='Emissão local: '+g.issuedAt+' (UTC)';$('paper').scrollIntoView({block:'nearest'})}
function draw(){
 let b;try{b=own(read())}catch(e){note(e.message);return}
 const gs=b?.grants||[],a=core.available(b,now()),p=core.pending(b);$('work').hidden=!gs.length;$('available').textContent=a.length;$('pending').textContent=p.length;$('validity').textContent=fmt(gs[0]?.expires_at);
 $('prepare').disabled=busy||!cacheReady||!catalog?.policy.enabled||(!b?.request&&!catalog?.services.length)||gs.some(g=>g.status==='reserved');
 $('issue').disabled=busy||!cacheReady||!a.length||!$('confirmed').checked;$('sync').disabled=busy||!p.length;$('discard').disabled=busy||!gs.some(g=>g.status==='reserved'&&!g.issuedAt)||!!p.length;
 $('rows').replaceChildren(...gs.map(g=>{const tr=document.createElement('tr');for(const val of [g.code,g.conflict|| (g.status==='synced'?'Sincronizada':g.status==='discarded'?'Descartada':g.status==='manual_closed'?'Encerrada manualmente':g.issuedAt?'Pendente de sincronização':new Date(g.expires_at)<now()?'Vencida (não usada)':'Disponível'),g.official_code||'—']){const td=document.createElement('td');td.textContent=val;tr.append(td)}const td=document.createElement('td'),btn=document.createElement('button');btn.textContent='Reimprimir';btn.disabled=!g.issuedAt;btn.onclick=()=>receipt(g,b);td.append(btn);tr.append(td);return tr}))
}
async function lock(fn){if(busy)return;if(!navigator.locks){note('Navegador não suporta travamento seguro. Use navegador atualizado.');return}busy=true;draw();try{await navigator.locks.request(key,async()=>{if(device()?.credential!==credential)throw Error('Vínculo do equipamento alterado.');await fn(own(read()))})}catch(e){note(e.message||'Falha. Preserve os dados locais.')}finally{busy=false;draw()}}
async function refresh(){try{catalog=await api();const s=$('service'),prior=s.value;s.replaceChildren(...catalog.services.map(x=>new Option(x.name,x.id)));if(catalog.services.some(x=>String(x.id)===prior))s.value=prior;$('count').max=catalog.policy.batch_limit;$('count').value=Math.min(Number($('count').value)||5,catalog.policy.batch_limit);note(catalog.policy.enabled?'Unidade conectada. Prepare reservas antes da falha.':'Contingência desativada nesta unidade.')}catch{catalog=null;note('Sem conexão ou equipamento não autorizado. Reservas locais permanecem disponíveis até a validade.')}draw()}
$('refresh').onclick=refresh;$('confirmed').onchange=draw;
$('prepare').onclick=()=>lock(async b=>{
 if(b?.grants?.some(g=>g.status==='reserved'))throw Error('Finalize o lote anterior.');
 if(!b?.request){if(!catalog?.policy.enabled)throw Error('Conecte o equipamento para preparar o lote.');if(b?.grants?.length&&!confirm('O lote anterior está encerrado. Guarde os comprovantes necessários antes de preparar novo lote. Continuar?'))return;
  b={fingerprint,institution:catalog.institution,unitName:catalog.unitName,request:{action:'allocate',batchId:crypto.randomUUID(),serviceId:Number($('service').value),priority:$('priority').value,count:Number($('count').value)},grants:[]};save(b)
 }
 const r=await api(b.request);b.grants=r.grants;b.request=null;save(b);note('Lote salvo neste navegador. Nenhuma senha oficial foi emitida.');
});
$('issue').onclick=()=>lock(async b=>{if(!$('confirmed').checked)throw Error('Confirme a contingência.');const g=core.issue(b,now());save(b);$('confirmed').checked=false;receipt(g,b);note('Comprovante provisório salvo. Imprima e guarde até sincronizar.')});
$('sync').onclick=()=>lock(async b=>{for(const g of core.pending(b)){const x=await api({action:'sync',grantId:g.id,issuedAt:g.issuedAt});core.merge(b,x.grant);save(b)}note('Pendências locais sincronizadas. Entregue a senha oficial correspondente; preserve comprovantes.')});
$('discard').onclick=()=>lock(async b=>{if(core.pending(b).length)throw Error('Sincronize ou revise as emissões antes de encerrar.');if(!confirm('Descartar apenas reservas nunca utilizadas? Esta ação é definitiva.'))return;for(const g of b.grants.filter(g=>g.status==='reserved'&&!g.issuedAt)){const x=await api({action:'discard',grantId:g.id});core.merge(b,x.grant);save(b)}note('Reservas não usadas encerradas.')});
$('print').onclick=()=>window.print();window.addEventListener('storage',e=>{if(e.key===key||e.key==='annaFlowDevice')draw()});window.addEventListener('online',refresh);window.addEventListener('offline',()=>{catalog=null;note('Conexão indisponível. Use somente reservas válidas.');draw()});
(async()=>{try{const d=device();if(d?.status!=='active'||!['totem','recepcao'].includes(d.kind)||!d.credential)throw Error('Vincule um totem ou recepção antes de usar.');
 credential=d.credential;fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(credential))),x=>x.toString(16).padStart(2,'0')).join('');
 own(read());if(!navigator.locks||!('serviceWorker' in navigator))throw Error('Navegador não suporta operação local segura.');
 try{await navigator.serviceWorker.register('/contingency-sw.js',{scope:'/contingency.html'});const reg=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('cache')),10000))]);cacheReady=!!reg.active}catch{cacheReady=!!navigator.serviceWorker.controller}
 $('cacheStatus').textContent=cacheReady?'Recursos locais preparados. Faça um teste de desconexão supervisionado antes de uso real.':'Não foi possível preparar a página offline. Não emita.';
 await refresh();
 }catch(e){note(e.message)}})();
})();
