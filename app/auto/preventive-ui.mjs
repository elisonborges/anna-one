const el=(tag,text)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;return x},br=d=>d?d.split('-').reverse().join('/'):'—',km=n=>n===null?'—':Number(n).toLocaleString('pt-BR')+' km';
const categories={oil:'Óleo',filters:'Filtros',tires:'Pneus',brakes:'Freios',general:'Revisão geral',other:'Outro serviço'};
export function preventiveUi({getUnit,submit,canWrite}){
 const root=document.getElementById('preventive-root');
 if(!root)throw Error('Área de revisões não encontrada.');
 const msg=el('p'),list=el('div'),form=el('form'),heading=el('h3','Novo plano');
 form.className='auto-fields';const layout=el('div'),editor=el('section'),overview=el('section');layout.className='grid';editor.append(heading,form);overview.append(msg,list);layout.append(editor,overview);root.append(el('p','Cadastre uma data ou quilometragem. Se usar as duas, a revisão vence ao atingir a primeira. O km é o último registrado na oficina. Avisos são opcionais e aparecem somente aqui; não enviamos mensagens externas.'),layout);
 const field=(name,input)=>{const l=el('label',name);l.append(input);form.append(l);return input};
 const vehicle=field('Veículo',el('select')),category=field('Serviço',el('select'));
 for(const [value,label] of Object.entries(categories))category.append(new Option(label,value));
 const input=(type,min,max)=>{const i=el('input');i.type=type;if(min!==undefined)i.min=min;if(max!==undefined)i.max=max;return i};
 const dueDay=field('Próxima data (opcional)',input('date','2000-01-01','2099-12-31')),dueKm=field('Próximo km (opcional)',input('number',0,3000000)),days=field('Repetir a cada (dias)',input('number',1,730)),intervalKm=field('Repetir a cada (km)',input('number',1,100000)),reminder=field('Mostrar aviso de revisão',input('checkbox'));
 const save=el('button','Salvar plano');save.type='submit';form.append(save);
 const cancel=el('button','Cancelar edição');cancel.type='button';form.append(cancel);cancel.hidden=true;
 let data=null,state=null,editing=null,unitId=null;
 const val=i=>i.value===''?null:Number(i.value),current=()=>data?.plans.find(x=>x.planId===editing);
 function reset(){editing=null;heading.textContent='Novo plano';cancel.hidden=true;form.reset();controls();}
 function controls(){const writable=!!data&&canWrite();for(const i of form.elements)i.disabled=!writable;vehicle.disabled=!writable||!!editing;save.disabled=!writable||!vehicle.value||(!dueDay.value&&dueKm.value==='');for(const b of list.querySelectorAll('button'))b.disabled=!writable;}
 form.addEventListener('input',controls);cancel.onclick=reset;
 function edit(p){editing=p.planId;heading.textContent='Editar plano · '+categories[p.category];cancel.hidden=false;vehicle.value=p.vehicleId;category.value=p.category;dueDay.value=p.dueDay??'';dueKm.value=p.dueKm??'';days.value=p.intervalDays??'';intervalKm.value=p.intervalKm??'';reminder.checked=p.reminderEnabled;controls();}
 function action(p,type,extra){if(canWrite()&&data)submit(type,{id:crypto.randomUUID(),unitId:getUnit().id,planId:p.planId,revision:p.revision,...extra});}
 form.onsubmit=e=>{e.preventDefault();if(!canWrite()||!data)return;const p=current(),id=crypto.randomUUID();submit('preventive-save',{id,unitId:getUnit().id,planId:p?.planId??id,revision:p?.revision??0,vehicleId:vehicle.value,category:category.value,dueDay:dueDay.value||null,dueKm:val(dueKm),intervalDays:val(days),intervalKm:val(intervalKm),reminderEnabled:reminder.checked});reset();};
 function render(s,d){
  const next=s?.unit?.id??null;if(next!==unitId){form.reset();editing=null;heading.textContent='Novo plano';cancel.hidden=true;}unitId=next;state=s;data=d;
  const old=vehicle.value;vehicle.replaceChildren(new Option('Selecione…',''),...(s?.vehicles||[]).map(v=>new Option(v.plate+' · '+v.model,v.id)));if([...vehicle.options].some(x=>x.value===old))vehicle.value=old;
  msg.textContent=!s?'Selecione o estabelecimento.':!d?'Revisões indisponíveis. Atualize os dados.':d.plans.length?d.plans.filter(p=>p.showReminder).length+' aviso(s) de revisão vencida.':'Nenhuma revisão cadastrada.';
  list.replaceChildren();
  for(const p of d?.plans||[]){
   const v=s?.vehicles.find(x=>x.id===p.vehicleId),m=d.meters.find(x=>x.vehicleId===p.vehicleId),row=el('article');row.className='auto-row';
   const closed=p.action==='complete'&&!p.active;
   row.append(el('strong',(v?.plate||'Veículo fictício')+' · '+categories[p.category]),el('p',closed?'Concluído':p.status==='inactive'?'Pausado':p.status==='due'?(p.showReminder?'Atenção: revisão vencida':'Revisão vencida (aviso desativado)'):'Programado'),el('p','Próxima revisão: '+[p.dueDay?br(p.dueDay):null,p.dueKm!==null?km(p.dueKm):null].filter(Boolean).join(' ou ')),el('p','Último km: '+km(m?.odometer??null)+(m?.recordedAt?' · '+new Date(m.recordedAt).toLocaleDateString('pt-BR',{timeZone:'America/Fortaleza'}):'')));
   const history=d.revisions.filter(x=>x.planId===p.planId&&x.action==='complete');if(history.length){const details=el('details');details.append(el('summary','Histórico de revisões ('+history.length+')'));for(const h of history)details.append(el('p',br(h.completedDay)+' · '+km(h.completedKm)));row.append(details);}
   const actions=el('div');actions.className='auto-actions';const b=el('button','Editar');b.onclick=()=>edit(p);actions.append(b);
   if(!closed){const t=el('button',p.active?'Pausar':'Retomar');t.onclick=()=>action(p,'preventive-toggle',{active:!p.active});actions.append(t);}
   if(p.active){const c=el('button','Registrar realizado');c.onclick=()=>{if(confirm('Confirma realização da revisão hoje, usando o último km registrado? '+(p.intervalDays!==null||p.intervalKm!==null?'O próximo prazo será calculado automaticamente.':'O plano será concluído.')))action(p,'preventive-complete',{confirmed:true});};actions.append(c);}
   row.append(actions);list.append(row);
  }controls();
 }
 return {render,controls,clear:()=>render(null,null)};
}
