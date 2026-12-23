import {collectBrowserSummary} from './web-agent.js';
import {parseCSV,exportCSV} from './csv.js';
import {previewImport} from './identity.js';
const apiBase='https://anna-inventory-homolog.elisonborg.workers.dev/api/v1';
const authBase='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
const el=id=>document.getElementById(id);
const form=el('asset-form'),select=el('organization'),msg=el('asset-message'),list=el('asset-list');
const state={token:null,org:null,organizations:[],rows:[],page:0,editing:null,importRows:[],generation:0};
const pageSize=50;
const labels={available:'Disponível',in_use:'Em uso',maintenance:'Manutenção',stored:'Armazenado',retired:'Baixado'};
const profiles={master:'Master',institution_admin:'Administrador',operator:'Operador',viewer:'Consulta'};
const errors={admin_required:'Esta operação exige Master ou Administrador.',forbidden:'Permissão insuficiente.',stale_or_missing:'O registro mudou. Atualize a consulta antes de editar.',duplicate_identifier:'Patrimônio já cadastrado nesta organização. Nenhum registro foi sobrescrito.',invalid_asset:'Confira os campos obrigatórios.',database_unavailable:'Banco temporariamente indisponível.',authority_unavailable:'Validação institucional temporariamente indisponível.',missing_or_duplicate_patrimony:'Cada linha precisa de patrimônio único.',invalid_rows:'Há linhas inválidas.',invalid_batch:'Lote inválido.'};
const text=(id,value)=>el(id).textContent=value;
function hideData(message){state.generation++;state.token=null;state.org=null;state.rows=[];list.replaceChildren();reset();el('inventory-panel').hidden=true;el('organization-label').hidden=true;el('access-management').hidden=true;el('login').hidden=false;text('status',message);}
async function api(path,{method='GET',body,org=state.org}={}){
 const h={Authorization:'Bearer '+state.token,...(org?{'X-Organization-Id':org.id}:{}),...(body?{'Content-Type':'application/json'}:{})};
 const generation=state.generation;
 const r=await fetch(apiBase+path,{method,headers:h,body:body?JSON.stringify(body):undefined,cache:'no-store'});
 if(r.status===401){hideData('Sua sessão expirou. Entre novamente pelo Portal.');throw Error('Sessão expirada.');}
 const d=await r.json();if(r.status===403&&d.error==='forbidden'&&org&&generation===state.generation){state.generation++;state.rows=[];state.org=null;select.value='';list.replaceChildren();reset();el('inventory-panel').hidden=true;el('access-management').hidden=true;text('status','Acesso revogado ou não autorizado. Atualize a página para consultar as permissões do Portal.');}if(!r.ok)throw Error(errors[d.error]||'Não foi possível concluir a operação.');return d;
}
function reset(){state.editing=null;form.reset();form.hidden=true;text('form-title','Cadastrar ativo');}
function date(v){const d=new Date(v);return Number.isNaN(+d)?'—':new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Fortaleza'}).format(d);}
function cell(tr,v){const td=document.createElement('td');td.textContent=v||'—';tr.append(td);return td;}
function render(){list.replaceChildren();
 if(!state.rows.length){const tr=document.createElement('tr'),td=cell(tr,'Nenhum ativo neste filtro.');td.colSpan=7;list.append(tr);}
 for(const r of state.rows){const tr=document.createElement('tr'),name=cell(tr,r.name),category=document.createElement('small');category.textContent=r.category;name.append(category);cell(tr,r.patrimony);cell(tr,r.serial);cell(tr,r.location);cell(tr,labels[r.status]||'—');cell(tr,date(r.updated_at));const td=cell(tr,'');
 if(state.org.canWrite&&(r.status!=='retired'||state.org.canAdmin)){td.textContent='';const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent='Editar';b.onclick=()=>{state.editing=r;for(const k of ['name','category','patrimony','serial','location','status'])form.elements[k].value=r[k]??'';text('form-title','Editar ativo');form.hidden=false;form.elements.name.focus();};td.append(b);}list.append(tr);}
 text('page','Página '+(state.page+1)+' · '+state.rows.length+' registros');el('previous').disabled=state.page===0;el('next').disabled=state.rows.length<pageSize;el('export-assets').disabled=!state.rows.length;
}
async function load(){const generation=state.generation,org=state.org;if(!org)return;
 const d=await api('/assets?limit='+pageSize+'&offset='+state.page*pageSize+'&q='+encodeURIComponent(el('query').value),{org});
 if(generation!==state.generation)return;
 if(!Array.isArray(d.items))throw Error('Resposta inválida.');state.rows=d.items;render();text('asset-message','Consulta concluída.');
}
async function selectOrganization(){state.generation++;const g=state.generation;state.org=state.organizations.find(x=>x.id===select.value)||null;state.rows=[];state.page=0;state.importRows=[];el('access-management').hidden=true;el('csv-file').value='';text('csv-message','');el('csv-import').hidden=true;el('csv-preview').hidden=true;el('browser-report').hidden=true;el('query').value='';reset();list.replaceChildren();el('inventory-panel').hidden=true;if(!state.org)return;
 try{const org=state.org;const session=await api('/session',{org});if(g!==state.generation)return;if(session.organizationId!==org.id||!profiles[session.role])throw Error('Escopo inválido.');state.org={...org,role:session.role,canWrite:session.canWrite===true,canAdmin:session.canAdmin===true};const active=state.org;el('new-asset').hidden=!active.canWrite;el('import-card').hidden=!active.canAdmin;form.elements.status.querySelector('option[value=retired]').disabled=!active.canAdmin;el('access-management').hidden=!active.canAdmin;el('access-management').href=active.role==='master'?'/app/admin-master-preview.html':'/app/gestao-usuarios.html';text('status',profiles[active.role]+' · '+active.name);await load();if(g===state.generation)el('inventory-panel').hidden=false;}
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
