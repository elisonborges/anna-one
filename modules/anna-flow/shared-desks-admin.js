(()=>{'use strict';
const $=id=>document.getElementById(id),el=(tag,t)=>{const e=document.createElement(tag);e.textContent=t||'';return e};
let client,center,token,data,epoch=0,busy=false;
const section=el('section');section.className='fc-record';section.hidden=true;
const body=el('div');body.style.width='100%';section.append(body);
body.append(el('h3','Guichês físicos compartilhados e postos temporários'),el('p','Associe destinos já cadastrados em cada unidade ao mesmo guichê físico. A chamada é exclusiva; a janela temporária permite novas chamadas somente no período autorizado.'));
function field(label,tag,type){const l=el('label',label),v=el(tag);if(type)v.type=type;l.append(v);body.append(l);return v}
const name=field('Nome do guichê físico','input','text'),location=field('Localização','input','text');
name.maxLength=100;location.maxLength=120;
function btn(label,fn,root=body){const b=el('button',label);b.type='button';b.onclick=fn;root.append(b);return b}
const create=btn('Cadastrar guichê físico',()=>save({type:'create',name:name.value,location:location.value}));
const desk=field('Guichê físico','select'),destination=field('Destino da unidade','select'),services=field('Serviços autorizados (selecione um ou mais)','select');services.multiple=true;services.size=5;
const starts=field('Início opcional (horário local)','input','datetime-local'),ends=field('Fim opcional (horário local)','input','datetime-local');
const iso=v=>v?new Date(v).toISOString():null;
const grant=btn('Salvar vínculo',()=>save({type:'member',deskId:desk.value,destinationId:destination.value,serviceIds:[...services.selectedOptions].map(x=>x.value),startsAt:iso(starts.value),endsAt:iso(ends.value),active:true}));
const status=el('p');status.setAttribute('role','status');body.append(status);const records=el('div');body.append(records);
const mount=()=>{const e=$('fcSharedCenter');if(e&&!section.isConnected)e.closest('section').after(section)};
function options(select,rows,caption=x=>x.name){const old=select.value;select.replaceChildren(...rows.map(x=>new Option(caption(x),String(x.id))));if(rows.some(x=>String(x.id)===old))select.value=old;select.disabled=!rows.length}
function serviceOptions(){const d=data?.destinations.find(x=>String(x.id)===destination.value);options(services,data?.services.filter(s=>String(s.unit_id)===String(d?.unit_id))||[])}
destination.onchange=serviceOptions;
function draw(){
 options(desk,data.groups.filter(g=>g.active));options(destination,data.destinations,x=>x.client_name+' · '+x.unit_name+' · '+x.name);serviceOptions();
 create.disabled=false;grant.disabled=!desk.value||!destination.value;
 records.replaceChildren();
 for(const g of data.groups){
  const article=el('article');article.className='fc-record';const info=el('div');info.append(el('strong',g.name+' · '+(g.occupied?'Ocupado':g.active?'Livre':'Inativo')),el('p',g.location||'Sem localização'));article.append(info);
  btn('Editar',()=>{const n=prompt('Nome do guichê físico',g.name);if(n===null)return;const l=prompt('Localização',g.location||'');if(l!==null)save({type:'group',deskId:g.id,name:n,location:l,active:g.active})},article);
  btn(g.active?'Inativar':'Reativar',()=>save({type:'group',deskId:g.id,name:g.name,location:g.location,active:!g.active}),article);
  for(const m of data.members.filter(m=>String(m.desk_id)===String(g.id))){
   const d=data.destinations.find(d=>String(d.id)===String(m.destination_id));
   const item=el('p', (d?d.client_name+' · '+d.unit_name+' · '+d.name:'Destino '+m.destination_id)+' · '+(m.active?'Vinculado':'Revogado')+(m.ends_at?' · até '+new Date(m.ends_at).toLocaleString('pt-BR'):''));
   if(m.active)btn('Revogar vínculo',()=>save({type:'member',deskId:g.id,destinationId:m.destination_id,active:false}),item);
   article.append(item);
  }
  records.append(article);
 }
}
async function api(payload){const r=await fetch('/api/shared-desks?client='+encodeURIComponent(client)+'&center='+encodeURIComponent(center),{method:payload?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:payload?JSON.stringify(payload):undefined,cache:'no-store'});const j=await r.json();if(!r.ok)throw Error(j.error||'Consulta indisponível');return j}
async function load(){const n=++epoch;create.disabled=grant.disabled=true;try{const j=await api();if(n!==epoch)return;data=j;draw();status.textContent='Cadastro atualizado.'}catch(e){if(n===epoch)status.textContent=e.message}}
async function save(payload){if(busy||!data||section.hidden)return;busy=true;const n=epoch;try{await api(payload);if(n!==epoch)return;await load();status.textContent='Configuração salva.'}catch(e){if(n===epoch)status.textContent=e.message}finally{busy=false}}
window.flowSharedDesksLoad=(c,ce,t,master)=>{mount();client=c;center=ce;token=t;data=null;epoch++;section.hidden=!master||!c||!ce;if(!section.hidden)load()};
})();
