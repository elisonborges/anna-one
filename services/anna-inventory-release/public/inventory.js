import {collectBrowserSummary} from './web-agent.js';
import {parseCSV,exportCSV} from './csv.js';
import {previewImport} from './identity.js';
const apiBase='https://anna-inventory-homolog.elisonborg.workers.dev/api/v1';
const authBase='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
const el=id=>document.getElementById(id);
const form=el('asset-form'),select=el('organization'),msg=el('asset-message'),list=el('asset-list');
const state={token:null,org:null,organizations:[],rows:[],page:0,editing:null,importRows:[],generation:0,locPage:0,locRows:[],parent:null,moveAsset:null,historyAsset:null,historyPage:0,locEpoch:0,moveEpoch:0,historyEpoch:0};
const pageSize=50;
const labels={available:'Disponível',in_use:'Em uso',maintenance:'Manutenção',stored:'Armazenado',retired:'Baixado'};
const profiles={master:'Master',institution_admin:'Administrador',operator:'Operador',viewer:'Consulta'};
const errors={admin_required:'Esta operação exige Master ou Administrador.',forbidden:'Permissão insuficiente.',stale_or_missing:'O registro mudou. Atualize a consulta antes de editar.',duplicate_identifier:'Patrimônio já cadastrado nesta organização. Nenhum registro foi sobrescrito.',invalid_asset:'Confira os campos obrigatórios.',database_unavailable:'Banco temporariamente indisponível.',authority_unavailable:'Validação institucional temporariamente indisponível.',missing_or_duplicate_patrimony:'Cada linha precisa de patrimônio único.',invalid_rows:'Há linhas inválidas.',invalid_batch:'Lote inválido.',invalid_location:'Confira código, nome e tipo.',duplicate_location_code:'Já existe um local com esse código.',invalid_parent:'Local superior indisponível.',location_depth:'Limite de hierarquia atingido.',location_in_use:'O local ainda possui ativos ou sublocais ativos.',invalid_destination:'Destino não encontrado ou inativo.',same_destination:'O ativo já está neste local.',retired_asset:'Reative o ativo antes de movimentar.',stale_revision:'O ativo mudou. Atualize a lista e tente novamente.',invalid_movement:'Selecione um destino e informe o motivo.',asset_not_found:'Ativo não encontrado.',location_not_found:'Local não encontrado.'};
const text=(id,value)=>el(id).textContent=value;
function hideData(message){state.generation++;state.token=null;state.org=null;state.rows=[];list.replaceChildren();reset();el('inventory-panel').hidden=true;el('organization-label').hidden=true;el('access-management').hidden=true;el('login').hidden=false;text('status',message);}
async function api(path,{method='GET',body,org=state.org}={}){
 const h={Authorization:'Bearer '+state.token,...(org?{'X-Organization-Id':org.id}:{}),...(body?{'Content-Type':'application/json'}:{})};
 const generation=state.generation;
 const r=await fetch(apiBase+path,{method,headers:h,body:body?JSON.stringify(body):undefined,cache:'no-store'});
 if(r.status===401){hideData('Sua sessão expirou. Entre novamente pelo Portal.');throw Error('Sessão expirada.');}
 const d=await r.json();if(r.status===403&&d.error==='forbidden'&&org&&generation===state.generation){state.generation++;state.rows=[];state.org=null;select.value='';list.replaceChildren();reset();el('inventory-panel').hidden=true;el('access-management').hidden=true;text('status','Acesso revogado ou não autorizado. Atualize a página para consultar as permissões do Portal.');}if(!r.ok)throw Error(errors[d.error]||'Não foi possível concluir a operação.');return d;
}
function reset(){state.editing=null;form.reset();form.elements.location.disabled=false;form.hidden=true;text('form-title','Cadastrar ativo');}
function date(v){const d=new Date(v);return Number.isNaN(+d)?'—':new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Fortaleza'}).format(d);}
function cell(tr,v){const td=document.createElement('td');td.textContent=v||'—';tr.append(td);return td;}
function render(){list.replaceChildren();
 if(!state.rows.length){const tr=document.createElement('tr'),td=cell(tr,'Nenhum ativo neste filtro.');td.colSpan=7;list.append(tr);}
 for(const r of state.rows){const tr=document.createElement('tr'),name=cell(tr,r.name),category=document.createElement('small');category.textContent=r.category;name.append(category);cell(tr,r.patrimony);cell(tr,r.serial);cell(tr,r.location);cell(tr,labels[r.status]||'—');cell(tr,date(r.updated_at));const td=cell(tr,'');td.textContent='';td.className='row-actions';
 if(state.org.canWrite&&(r.status!=='retired'||state.org.canAdmin)){td.textContent='';const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent='Editar';b.onclick=()=>{state.editing=r;for(const k of ['name','category','patrimony','serial','location','status'])form.elements[k].value=r[k]??'';form.elements.location.disabled=true;text('form-title','Editar ativo');form.hidden=false;form.elements.name.focus();};td.append(b);}if(state.org.canWrite&&r.status!=='retired')td.append(action('Movimentar',()=>openMovement(r)));td.append(action('Histórico',()=>openHistory(r)));list.append(tr);}
 text('page','Página '+(state.page+1)+' · '+state.rows.length+' registros');el('previous').disabled=state.page===0;el('next').disabled=state.rows.length<pageSize;el('export-assets').disabled=!state.rows.length;
}
async function load(){const generation=state.generation,org=state.org;if(!org)return;
 const d=await api('/assets?limit='+pageSize+'&offset='+state.page*pageSize+'&q='+encodeURIComponent(el('query').value),{org});
 if(generation!==state.generation)return;
 if(!Array.isArray(d.items))throw Error('Resposta inválida.');state.rows=d.items;render();text('asset-message','Consulta concluída.');
}
async function selectOrganization(){state.generation++;const g=state.generation;state.org=state.organizations.find(x=>x.id===select.value)||null;state.rows=[];state.page=0;state.importRows=[];resetLocations();el('access-management').hidden=true;el('csv-file').value='';text('csv-message','');el('csv-import').hidden=true;el('csv-preview').hidden=true;el('browser-report').hidden=true;el('query').value='';reset();list.replaceChildren();el('inventory-panel').hidden=true;if(!state.org)return;
 try{const org=state.org;const session=await api('/session',{org});if(g!==state.generation)return;if(session.organizationId!==org.id||!profiles[session.role])throw Error('Escopo inválido.');state.org={...org,role:session.role,canWrite:session.canWrite===true,canAdmin:session.canAdmin===true};const active=state.org;el('new-asset').hidden=!active.canWrite;el('new-location').hidden=!active.canAdmin;el('import-card').hidden=!active.canAdmin;form.elements.status.querySelector('option[value=retired]').disabled=!active.canAdmin;el('access-management').hidden=!active.canAdmin;el('access-management').href=active.role==='master'?'/app/admin-master-preview.html':'/app/gestao-usuarios.html';text('status',profiles[active.role]+' · '+active.name);await load();if(g===state.generation){el('inventory-panel').hidden=false;await loadLocations().catch(e=>{if(g===state.generation)text('location-message',e.message);});}}
 catch(e){if(g===state.generation)text('status',e.message);}
}
select.onchange=()=>selectOrganization();
el('new-asset').onclick=()=>{reset();form.hidden=false;form.elements.name.focus();};el('cancel-edit').onclick=reset;
el('search-form').onsubmit=async e=>{e.preventDefault();state.page=0;try{await load();}catch(x){msg.textContent=x.message;}};
for(const [id,step] of [['previous',-1],['next',1]])el(id).onclick=async()=>{state.page+=step;try{await load();}catch(e){msg.textContent=e.message;state.page-=step;}};
form.onsubmit=async e=>{e.preventDefault();const g=state.generation,org=state.org,editing=state.editing,body=Object.fromEntries(new FormData(form));if(editing)body.revision=editing.revision;const b=form.querySelector('button[type=submit]');b.disabled=true;
 try{await api('/assets'+(editing?'/'+editing.id:''),{method:editing?'PUT':'POST',body,org});if(g!==state.generation)return;reset();await load();msg.textContent='Ativo salvo com sucesso.';}catch(x){if(g===state.generation)msg.textContent=x.message;}finally{b.disabled=false;}};
el('export-assets').onclick=()=>{const u=URL.createObjectURL(new Blob([exportCSV(state.rows)],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=u;a.download='anna-inventory.csv';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
el('browser-scan').onclick=()=>{const p=el('browser-report');p.textContent=JSON.stringify(collectBrowserSummary(),null,2);p.hidden=false;};
el('csv-file').onchange=async()=>{const g=state.generation;state.importRows=[];el('csv-preview').hidden=true;el('csv-import').hidden=true;
 try{const f=el('csv-file').files[0];if(!f)return;if(f.size>1000000)throw Error('Arquivo acima de 1 MB.');const rows=parseCSV(await f.text());if(g!==state.generation)return;const plan=previewImport(rows);const valid=rows.length>0&&rows.length<=100&&rows.every(r=>r.patrimony?.trim())&&plan.every(p=>p.status==='ready');text('csv-message',rows.length+' linhas analisadas. '+(valid?'Pronto para confirmação.':'Revise os campos, patrimônios únicos e limite de 100 linhas.'));text('csv-preview',JSON.stringify(plan.slice(0,50),null,2));el('csv-preview').hidden=false;if(valid){state.importRows=rows;el('csv-import').hidden=false;}}
 catch(e){text('csv-message','CSV inválido ou acima dos limites.');}};
el('csv-import').onclick=async()=>{const g=state.generation,org=state.org,rows=state.importRows;if(!rows.length||!org?.canAdmin||!confirm('Cadastrar '+rows.length+' ativos em '+org.name+'?'))return;el('csv-import').disabled=true;
 try{const r=await api('/import',{method:'POST',body:{rows},org});if(g!==state.generation)return;state.importRows=[];el('csv-import').hidden=true;el('csv-file').value='';text('csv-message',r.created+' ativos cadastrados.');await load();}catch(e){if(g===state.generation)text('csv-message',e.message);}finally{el('csv-import').disabled=false;}};

const kinds={campus:'Campus/unidade',building:'Prédio',floor:'Andar',room:'Sala/laboratório',storage:'Depósito',other:'Outro'};
function action(label,fn){const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;b.onclick=fn;return b;}
function resetLocations(){state.locEpoch++;state.moveEpoch++;state.historyEpoch++;state.locPage=0;state.locRows=[];state.parent=null;state.moveAsset=null;state.historyAsset=null;state.historyPage=0;el('location-list').replaceChildren();el('history-list').replaceChildren();el('location-query').value='';el('location-form').hidden=true;el('movement-panel').hidden=true;el('history-panel').hidden=true;el('location-form').reset();el('movement-form').reset();text('location-message','');}
function beginLocation(parent=null){if(!state.org?.canAdmin)return;state.parent=parent;el('location-form').reset();text('location-parent',parent?'Sublocal de: '+parent.path:'Local principal');text('location-form-title',parent?'Cadastrar sublocal':'Cadastrar local');el('location-form').hidden=false;el('location-form').elements.code.focus();}
function renderLocations(){const target=el('location-list');target.replaceChildren();if(!state.locRows.length){const tr=document.createElement('tr');cell(tr,'Nenhum local encontrado.').colSpan=5;target.append(tr);}
 for(const l of state.locRows){const tr=document.createElement('tr');cell(tr,l.code);cell(tr,l.path);cell(tr,kinds[l.kind]||l.kind);cell(tr,l.active?'Ativo':'Inativo');const td=cell(tr,'');td.textContent='';td.className='row-actions';
  if(state.org.canAdmin){if(l.active)td.append(action('Sublocal',()=>beginLocation(l)));td.append(action(l.active?'Desativar':'Reativar',async()=>{const g=state.generation,org=state.org;if(!confirm((l.active?'Desativar ':'Reativar ')+l.path+'?'))return;try{await api('/locations/'+l.id,{method:'PUT',body:{active:!l.active},org});if(g===state.generation){await loadLocations();text('location-message','Situação atualizada.');}}catch(e){if(g===state.generation)text('location-message',e.message);}}));}target.append(tr);}
 text('location-page','Página '+(state.locPage+1)+' · '+state.locRows.length+' locais');el('location-prev').disabled=state.locPage===0;el('location-next').disabled=state.locRows.length<50;
}
async function loadLocations(){const g=state.generation,e=++state.locEpoch,org=state.org;if(!org)return;const d=await api('/locations?limit=50&offset='+50*state.locPage+'&q='+encodeURIComponent(el('location-query').value),{org});if(g!==state.generation||e!==state.locEpoch)return;state.locRows=d.items;renderLocations();text('location-message','Consulta concluída.');}
el('new-location').onclick=()=>beginLocation();el('cancel-location').onclick=()=>{state.parent=null;el('location-form').hidden=true;};
el('location-search').onsubmit=async e=>{e.preventDefault();state.locPage=0;try{await loadLocations();}catch(x){text('location-message',x.message);}};
for(const [id,step] of [['location-prev',-1],['location-next',1]])el(id).onclick=async()=>{state.locPage+=step;try{await loadLocations();}catch(e){text('location-message',e.message);state.locPage-=step;}};
el('location-form').onsubmit=async e=>{e.preventDefault();const g=state.generation,org=state.org,f=el('location-form');if(!org?.canAdmin)return;const data=Object.fromEntries(new FormData(f));data.parent_id=state.parent?.id??null;const b=f.querySelector('button');b.disabled=true;
 try{await api('/locations',{method:'POST',body:data,org});if(g!==state.generation)return;f.hidden=true;state.parent=null;state.locPage=0;el('location-query').value='';await loadLocations();text('location-message','Local cadastrado.');}catch(x){if(g===state.generation)text('location-message',x.message);}finally{b.disabled=false;}};
async function destinations(){const g=state.generation,e=++state.moveEpoch,org=state.org,r=state.moveAsset;if(!org||!r)return;const d=await api('/locations?active=1&limit=100&q='+encodeURIComponent(el('destination-query').value),{org});if(g!==state.generation||e!==state.moveEpoch)return;const active=d.items.filter(l=>l.active&&l.id!==r.location_id);el('destination').replaceChildren(new Option('Selecione o destino',''),...active.map(l=>new Option(l.code+' · '+l.path,l.id)));text('movement-message',active.length?'Escolha o destino.':'Nenhum destino ativo encontrado. Cadastre um local ou altere a busca.');}
async function openMovement(row){if(!state.org?.canWrite||row.status==='retired')return;state.moveAsset=row;el('movement-form').reset();el('destination-query').value='';text('movement-heading','Movimentar · '+row.name);text('movement-origin','Local atual: '+(row.location||'Não informado')+(row.location_id?'':' (registro anterior não estruturado)'));el('movement-panel').hidden=false;el('history-panel').hidden=true;el('movement-panel').scrollIntoView({block:'nearest'});try{await destinations();}catch(e){text('movement-message',e.message);}}
el('close-movement').onclick=()=>{state.moveEpoch++;state.moveAsset=null;el('movement-panel').hidden=true;};
el('destination-search').onsubmit=async e=>{e.preventDefault();try{await destinations();}catch(x){text('movement-message',x.message);}};
el('movement-form').onsubmit=async e=>{e.preventDefault();const g=state.generation,org=state.org,row=state.moveAsset,f=el('movement-form');if(!org?.canWrite||!row)return;const data=Object.fromEntries(new FormData(f));data.revision=row.revision;if(!confirm('Registrar transferência de '+row.name+' para '+el('destination').selectedOptions[0]?.textContent+'?'))return;const b=f.querySelector('button');b.disabled=true;
 try{await api('/assets/'+row.id+'/movements',{method:'POST',body:data,org});if(g!==state.generation)return;el('movement-panel').hidden=true;state.moveAsset=null;await load();text('asset-message','Movimentação registrada com sucesso.');await openHistory(row);}catch(x){if(g===state.generation)text('movement-message',x.message);}finally{b.disabled=false;}};
async function loadHistory(){const g=state.generation,e=++state.historyEpoch,org=state.org,row=state.historyAsset;if(!org||!row)return;const d=await api('/assets/'+row.id+'/movements?limit=50&offset='+50*state.historyPage,{org});if(g!==state.generation||e!==state.historyEpoch)return;const target=el('history-list');target.replaceChildren();for(const m of d.items){const tr=document.createElement('tr');cell(tr,date(m.occurred_at));cell(tr,m.from_label||'Não informado');cell(tr,m.to_label);cell(tr,m.reason);const who=cell(tr,(profiles[m.actor_role]||'Operador')+' · '+String(m.actor_id).slice(0,8));who.title='Identificador central: '+m.actor_id;target.append(tr);}if(!d.items.length){const tr=document.createElement('tr');cell(tr,'Nenhuma movimentação registrada.').colSpan=5;target.append(tr);}text('history-page','Página '+(state.historyPage+1)+' · '+d.items.length+' movimentos');el('history-prev').disabled=state.historyPage===0;el('history-next').disabled=d.items.length<50;text('history-message','Histórico permanente por ativo.');}
async function openHistory(row){state.historyAsset=row;state.historyPage=0;state.moveEpoch++;state.moveAsset=null;el('movement-panel').hidden=true;text('history-heading','Histórico · '+row.name);el('history-panel').hidden=false;el('history-panel').scrollIntoView({block:'nearest'});try{await loadHistory();}catch(e){text('history-message',e.message);}}
el('close-history').onclick=()=>{state.historyEpoch++;state.historyAsset=null;el('history-panel').hidden=true;};
for(const [id,step] of [['history-prev',-1],['history-next',1]])el(id).onclick=async()=>{state.historyPage+=step;try{await loadHistory();}catch(e){text('history-message',e.message);state.historyPage-=step;}};
const jwt=x=>typeof x==='string'&&x.split('.').length===3;
async function init(){
 try{
 const {createAuthClient}=await import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle');
 const auth=createAuthClient(authBase),session=await auth.getSession();const user=session?.data?.user||session?.data?.session?.user;
 if(!user){hideData('Entre com sua conta AnnA One.');return;}
 let t=session?.data?.session?.access_token;
 if(!jwt(t)){const r=await fetch(authBase+'/token',{credentials:'include',cache:'no-store'});if(r.ok){const d=await r.json();t=typeof d==='string'?d:d?.token||d?.data?.token||d?.access_token;}}
 if(!jwt(t)){hideData('Sessão central não disponível. Entre pelo Portal.');return;}state.token=t;
 const c=await api('/context');if(!Array.isArray(c.organizations))throw Error('Resposta inválida.');
 state.organizations=c.organizations;el('logout').hidden=false;el('master-link').hidden=!c.master;
 text('status',c.master?'Master · escolha uma organização.':'Selecione uma organização autorizada.');
 el('logout').onclick=async()=>{hideData('Sessão encerrada.');try{await auth.signOut();}finally{location.replace('/app/login-neon.html?signed_out=1');}};
 if(!state.organizations.length){text('status','Não há organização com acesso liberado. Solicite a liberação no Portal AnnA One.');return;}
 select.replaceChildren(new Option('Selecione a organização',''),...state.organizations.map(o=>new Option(o.name+' · '+(profiles[o.role]||'Consulta'),o.id)));el('organization-label').hidden=false;
 if(state.organizations.length===1){select.value=state.organizations[0].id;await selectOrganization();}

 }catch(e){hideData('Não foi possível validar a sessão ou o serviço. Tente novamente pelo Portal.');}
}
if(location.origin==='https://annaone.com.br')init();else location.replace('https://annaone.com.br/inventory/');
