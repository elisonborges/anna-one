const $=id=>document.getElementById(id),e=(tag,t,cl)=>{const x=document.createElement(tag);if(t!==undefined)x.textContent=t;if(cl)x.className=cl;return x};
const roles={mechanic:'Mecânico',assistant:'Auxiliar',electrical:'Elétrica',tires:'Pneus',advisor:'Atendimento',other:'Outra função'};
const labels={evaluation:'Avaliação administrativa',service:'Mão de obra',part:'Peça fictícia',tire:'Pneu fictício',other:'Outro item fictício'};
const status={assigned:'Atribuído',working:'Em execução',paused:'Em pausa',completed:'Concluído',cancelled:'Cancelado'};
const active=['assigned','working','paused'],money=c=>(c/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}),duration=ms=>{const s=Math.floor(ms/1000);return Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'min '+s%60+'s'};
const elButton=(title,fn,secondary=true)=>{let b=e('button',title,secondary?'secondary':undefined);b.type='button';b.onclick=fn;return b};
function options(x,list,name,val=k=>k.id,placeholder=null){const old=x.value;x.replaceChildren(...(placeholder?[new Option(placeholder,'')]:[]),...list.map(k=>new Option(name(k),val(k))));if([...x.options].some(o=>o.value===old))x.value=old}
function row(root,title,small){const x=e('article',undefined,'auto-row');x.append(e('strong',title),e('small',small));root.append(x);return x}
export function teamUi({getUnit,submit,canWrite}){
 let data=null,events=[],staff=[],labor=[],workshop=[],loaded=false,edit=null;
 const teamRoot=$('team-list'),workRoot=$('labor-list'),dash=$('team-stats'),report=$('team-report');
 const current=(arr,key)=>{const m=new Map();for(const x of arr)m.set(x[key],x);return [...m.values()]};
 const openOrders=()=>workshop.filter(x=>['waiting','working'].includes(x.snapshot?.order?.status));
 const selectedOrder=()=>openOrders().find(x=>x.intakeId===$('labor-order').value);
 const activeStaff=()=>staff.filter(x=>x.active);
 function clear(){data=null;events=[];staff=[];labor=[];workshop=[];loaded=false;edit=null;for(const x of [teamRoot,workRoot,dash,report])x.replaceChildren();for(const id of ['labor-order','labor-item','labor-professional'])$(id).replaceChildren();}
 function beginEdit(x){edit=x;$('team-number').value=x.label.match(/\d+$/)?.[0]||'';$('team-role').value=x.role;$('team-hourly').value=(x.hourlyCents/100).toFixed(2);$('team-submit').textContent='Salvar revisão';$('team-cancel').hidden=false;controls()}
 function resetEdit(){edit=null;$('team-number').value='1';$('team-role').value='mechanic';$('team-hourly').value='0.00';$('team-submit').textContent='Cadastrar profissional';$('team-cancel').hidden=true;controls()}
 function orderItems(){
  const order=selectedOrder(),items=order?.snapshot?.quote?.items||[];
  const choices=items.map((x,i)=>({x,i})).filter(({i})=>order.snapshot.order.done[i]===false&&!labor.some(y=>y.intakeId===order.intakeId&&y.itemIndex===i&&y.status!=='cancelled'));
  options($('labor-item'),choices,({x,i})=>'Item '+(i+1)+' · '+(x.code==='catalog_part'?x.catalog?.title:labels[x.code]),x=>String(x.i),'Selecione o item');
  controls();
 }
 function render(state,es,result){
  const oldUnit=data?.unit?.id;data=state;events=Array.isArray(es)?es:[];workshop=current(events,'intakeId');loaded=!!result&&Array.isArray(result.staff)&&Array.isArray(result.labor);
  staff=loaded?current(result.staff,'professionalId'):[];labor=loaded?current(result.labor,'assignmentId'):[];
  if(oldUnit!==data?.unit?.id||edit&&!staff.some(x=>x.professionalId===edit.professionalId))resetEdit();
  if(edit){const currentStaff=staff.find(x=>x.professionalId===edit.professionalId);if(currentStaff?.revision!==edit.revision)resetEdit()}
  $('team-unavailable').hidden=loaded||!state;
  teamRoot.replaceChildren();workRoot.replaceChildren();dash.replaceChildren();report.replaceChildren();
  if(!loaded){for(const id of ['labor-order','labor-item','labor-professional'])$(id).replaceChildren();teamRoot.append(e('p','Equipe indisponível.','muted'));workRoot.append(e('p','Nenhuma atribuição disponível.','muted'));controls();return}
  for(const s of staff){const x=row(teamRoot,s.label+' · '+roles[s.role],(s.active?'Ativo':'Inativo')+' · Custo/hora estimado '+money(s.hourlyCents));const b=e('div',undefined,'auto-actions');b.append(elButton('Editar cadastro',()=>beginEdit(s)),elButton(s.active?'Inativar profissional':'Reativar profissional',()=>{if(confirm((s.active?'Inativar':'Reativar')+' este profissional fictício? Nenhum histórico será removido.'))void submit('team-toggle',{id:crypto.randomUUID(),unitId:getUnit().id,professionalId:s.professionalId,revision:s.revision,active:!s.active})}));x.append(b)}
  if(!staff.length)teamRoot.append(e('p','Nenhum profissional fictício cadastrado.','muted'));
  options($('labor-order'),openOrders(),x=>x.snapshot.order.code+' · '+(x.snapshot.order.status==='working'?'Em execução':'Aguardando box'),x=>x.intakeId,'Selecione a OS');options($('labor-professional'),activeStaff(),s=>s.label+' · '+roles[s.role],s=>s.professionalId,'Selecione o profissional');orderItems();
  const sorted=[...labor].sort((a,b)=>Number(!active.includes(a.status))-Number(!active.includes(b.status))||String(b.snapshot.lastActionAt).localeCompare(String(a.snapshot.lastActionAt)));
  for(const x of sorted){const s=x.snapshot,ws=workshop.find(w=>w.intakeId===x.intakeId),person=staff.find(p=>p.professionalId===x.professionalId);
   const article=row(workRoot,s.orderCode+' · Item '+(x.itemIndex+1)+' · '+status[x.status],s.professionalLabel+' · '+s.itemTitle+' × '+s.quantity);article.append(e('small','Tempo registrado: '+duration(s.workedMs)+' · Custo estimado: '+money(s.costCents)));
   if(s.status==='working')article.append(e('small','Em execução desde '+new Date(s.runningSince).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})));
   if(active.includes(x.status)&&ws?.snapshot.order&&person?.active){const actions=e('div',undefined,'auto-actions'),dispatch=action=>{if(action==='cancel'&&!confirm('Cancelar esta atribuição fictícia, mantendo o tempo e histórico já registrados?'))return;void submit('labor',{id:crypto.randomUUID(),unitId:getUnit().id,assignmentId:x.assignmentId,revision:x.revision,workshopRevision:ws.revision,action})};
   if(ws.snapshot.order.status==='working'){if(x.status==='assigned')actions.append(elButton('Iniciar serviço',()=>dispatch('start'),false));if(x.status==='paused')actions.append(elButton('Retomar serviço',()=>dispatch('resume'),false),elButton('Concluir serviço',()=>dispatch('complete')));if(x.status==='working')actions.append(elButton('Pausar serviço',()=>dispatch('pause')),elButton('Concluir serviço',()=>dispatch('complete'),false));}
   if(x.status!=='working')actions.append(elButton('Cancelar atribuição',()=>dispatch('cancel')));article.append(actions);}
   const h=e('details');h.append(e('summary','Histórico do serviço'));for(const ev of result.labor.filter(y=>y.assignmentId===x.assignmentId))h.append(e('p','Rev. '+ev.revision+' · '+status[ev.status]+' · '+new Date(ev.createdAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})+' · '+duration(ev.snapshot.workedMs)));article.append(h);
  }
  if(!labor.length)workRoot.append(e('p','Nenhum serviço atribuído.','muted'));
  for(const [v,t] of [[staff.filter(x=>x.active).length,'Equipe ativa'],[labor.filter(x=>x.status==='working').length,'Em execução'],[labor.filter(x=>x.status==='completed').length,'Concluídos'],[duration(labor.reduce((n,x)=>n+x.snapshot.workedMs,0)),'Tempo registrado']]){const x=e('div',undefined,'auto-stat');x.append(e('strong',String(v)),e('span',t));dash.append(x)}
  for(const s of staff){const xs=labor.filter(x=>x.professionalId===s.professionalId);const x=row(report,s.label,xs.filter(x=>x.status==='completed').length+' concluído(s) · '+xs.filter(x=>active.includes(x.status)).length+' aberto(s)');x.append(e('small','Tempo confirmado: '+duration(xs.reduce((n,y)=>n+y.snapshot.workedMs,0))+' · Custo estimado: '+money(xs.reduce((n,y)=>n+y.snapshot.costCents,0))))}
  if(!staff.length)report.append(e('p','Cadastre a equipe para acompanhar as atribuições.','muted'));
  controls();
 }
 function controls(){const ok=loaded&&canWrite();for(const id of ['team-form','labor-form'])for(const x of $(id).querySelectorAll('button,input,select'))x.disabled=!ok;$('team-number').disabled=!ok||!!edit;$('labor-item').disabled=!ok||!selectedOrder();$('labor-submit').disabled=!ok||!selectedOrder()||$('labor-item').value===''||$('labor-professional').value==='';for(const x of [...teamRoot.querySelectorAll('button'),...workRoot.querySelectorAll('button')])x.disabled=!ok}
 $('team-role').replaceChildren(...Object.entries(roles).map(([k,v])=>new Option(v,k)));
 $('team-cancel').onclick=resetEdit;
 $('team-form').onsubmit=ev=>{ev.preventDefault();if(!loaded||!canWrite())return;const id=crypto.randomUUID(),label=edit?.label||'Profissional fictício '+String(Number($('team-number').value));void submit('team-save',{id,unitId:getUnit().id,professionalId:edit?.professionalId||id,revision:edit?.revision||0,label,role:$('team-role').value,hourlyCents:Math.round(Number($('team-hourly').value)*100)})};
 $('labor-order').onchange=orderItems;$('labor-item').onchange=controls;$('labor-professional').onchange=controls;
 $('labor-form').onsubmit=ev=>{ev.preventDefault();if(!loaded||!canWrite())return;const order=selectedOrder(),p=activeStaff().find(x=>x.professionalId===$('labor-professional').value),i=$('labor-item').value;if(!order||!p||i==='')return;const id=crypto.randomUUID();void submit('labor',{id,assignmentId:id,unitId:getUnit().id,revision:0,action:'assign',intakeId:order.intakeId,itemIndex:Number(i),professionalId:p.professionalId,professionalRevision:p.revision,workshopRevision:order.revision})};
 return {render,clear,controls};
}
