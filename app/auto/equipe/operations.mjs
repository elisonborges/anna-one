const node=(tag,t)=>{const x=document.createElement(tag);if(t!==undefined)x.textContent=t;return x};
const latest=(rows,k)=>Object.values(Object.fromEntries((rows||[]).map(r=>[r[k],r])));
const money=v=>(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const categories={evaluation:'Avaliação',preventive:'Manutenção preventiva',tires:'Pneus',electrical:'Elétrica',parts:'Peças',other:'Outro'};
const itemNames={evaluation:'Avaliação',service:'Mão de obra',part:'Peça fictícia',tire:'Pneu fictício',other:'Outro'};
const status={waiting:'Aguardando box',working:'Em execução',ready:'Pronta',delivered:'Entregue',assigned:'Atribuído',paused:'Pausado',completed:'Concluído',cancelled:'Cancelado'};
const opt=(obj)=>Object.entries(obj);
function input(label,type,value='',attrs={}){
 const field=node('label',label),x=node('input');x.type=type;x.value=value;Object.assign(x,{required:true,...attrs});field.append(x);return {field,x};
}
function select(label,opts,placeholder='Selecione…'){
 const field=node('label',label),x=node('select');x.required=true;x.append(new Option(placeholder,''),...opts.map(([v,l])=>new Option(l,v)));field.append(x);return {field,x};
}
const value=f=>f.x.value,number=f=>Number(value(f)),today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function section(root,title){
 const box=node('section');box.className='panel';box.append(node('h3',title));root.append(box);return box;
}
function button(root,title,fn){
 const b=node('button',title);b.type='button';b.onclick=fn;root.append(b);return b;
}
function form(root,title,fields,verb,onSubmit){
 const details=node('details'),summary=node('summary',title),f=node('form'),grid=node('div');grid.className='auto-fields';
 for(const a of fields)grid.append(a.field);f.append(grid);const b=node('button',verb);b.type='submit';f.append(b);f.onsubmit=e=>{e.preventDefault();onSubmit()};details.append(summary,f);root.append(details);return {grid,details};
}
export function renderOperations(root,d,submit,download){
 const make=p=>({id:crypto.randomUUID(),unitId:d.unitId,...p}),run=(path,p)=>submit(path,make(p));
 if(d.details){
 const {customers,vehicles,appointments,intakes,unit}=d.details,vehicleOptions=vehicles.map(v=>[v.id,v.plate+' · '+v.brand+' '+v.model]),boxOptions=Array.from({length:unit.boxes},(_,i)=>[String(i+1),'Box '+(i+1)]);
 const rx=section(root,'Recepção e agenda'),cust=input('Número fictício do cliente','number','',{min:1,max:99999999}),kind=select('Tipo',[['person','Pessoa física'],['company','Empresa'],['public_body','Órgão público']]);kind.x.value='person';
 form(rx,'Cadastrar cliente',[cust,kind],'Salvar cliente',()=>run('customer',{label:'Cliente fictício '+value(cust),kind:value(kind)}));
 const c=select('Cliente',customers.map(x=>[x.id,x.label])),plate=input('Número TESTE-0000','number','',{min:0,max:9999}),type=select('Tipo de veículo',[['car','Carro'],['motorcycle','Moto'],['utility','Utilitário'],['truck','Caminhão'],['other','Outro']]),brand=input('Marca fictícia','text','Marca exemplo',{maxLength:50}),model=input('Modelo fictício','text','Modelo exemplo',{maxLength:60}),year=input('Ano','number','2024',{min:1900,max:2100}),km=input('Quilometragem','number','0',{min:0,max:3000000});type.x.value='car';
 form(rx,'Cadastrar veículo',[c,plate,type,brand,model,year,km],'Salvar veículo',()=>run('vehicle',{customerId:value(c),fleetId:null,plate:'TESTE-'+value(plate).padStart(4,'0'),vehicleType:value(type),brand:value(brand).trim(),model:value(model).trim(),modelYear:number(year),odometer:number(km)}));
 const car=select('Veículo',vehicleOptions),date=input('Dia','date',today()),start=input('Início','time','08:00',{min:'08:00',max:'17:30',step:900}),duration=select('Duração',[[30,'30 min'],[60,'1 hora'],[90,'1h30'],[120,'2 horas'],[180,'3 horas']]),bx=select('Box',boxOptions),category=select('Serviço',opt(categories));duration.x.value='30';bx.x.value='1';category.x.value='evaluation';
 form(rx,'Novo agendamento',[car,date,start,duration,bx,category],'Agendar',()=>{const [h,m]=value(start).split(':').map(Number),n=h*60+m;run('appointment',{vehicleId:value(car),day:value(date),start:n,end:n+number(duration),box:number(bx),category:value(category)})});
 for(const a of appointments.filter(a=>a.status==='scheduled')){const row=node('div');row.className='auto-row';row.append(node('p',(vehicles.find(v=>v.id===a.vehicleId)?.plate||'Veículo')+' · '+a.day.split('-').reverse().join('/')));button(row,'Cancelar horário',()=>{if(confirm('Cancelar este agendamento fictício?'))submit('cancel',{id:a.id,unitId:d.unitId,version:a.version})});rx.append(row);}
 const incoming=select('Veículo recebido',vehicleOptions),appointment=select('Agendamento de hoje (opcional)',appointments.filter(a=>a.status==='scheduled'&&a.day===today()).map(a=>[a.id,(vehicles.find(v=>v.id===a.vehicleId)?.plate||'')+' · '+categories[a.category]]),'Sem agendamento'),odo=input('Km de entrada','number','',{min:0,max:3000000}),kindIn=select('Serviço',opt(categories)),identified=input('Conferi a identificação','checkbox','');identified.x.required=true;
 appointment.x.required=false;kindIn.x.value='evaluation';
 appointment.x.onchange=()=>{const a=appointments.find(x=>x.id===value(appointment));if(a){incoming.x.value=a.vehicleId;kindIn.x.value=a.category}};
 form(rx,'Registrar chegada',[incoming,appointment,odo,kindIn,identified],'Registrar entrada',()=>run('intake',{vehicleId:value(incoming),appointmentId:value(appointment)||null,category:value(kindIn),odometer:number(odo),checklist:{identificationChecked:identified.x.checked,conditionRecorded:false,accessoriesDeclared:false}}));
 const ins=section(root,'Vistoria'),selection=select('Entrada',intakes.map(i=>[i.id,i.code+' · '+(vehicles.find(v=>v.id===i.vehicleId)?.plate||'')])),phase=select('Etapa',[['receipt','Entrada'],['delivery','Entrega']]),od=input('Quilometragem conferida','number','',{min:0,max:3000000}),fuel=select('Combustível',[['unknown','Não conferido'],['empty','Vazio'],['quarter','1/4'],['half','1/2'],['three_quarters','3/4'],['full','Cheio']]);
 phase.x.value='receipt';fuel.x.value='unknown';selection.x.onchange=()=>{od.x.value=intakes.find(i=>i.id===value(selection))?.odometer??''};
 const conditions={front:'Frente',rear:'Traseira',left:'Lateral esquerda',right:'Lateral direita',glass:'Vidros',wheels:'Rodas',interior:'Interior'},accessories={keys:'Chaves',spare:'Estepe',jack:'Macaco',tools:'Ferramentas',personal:'Objetos pessoais'};
 const area=Object.fromEntries(opt(conditions).map(([k,l])=>[k,select(l,[['not_checked','Não conferido'],['ok','Sem avaria'],['damage','Avaria']])])),acc=Object.fromEntries(opt(accessories).map(([k,l])=>[k,select(l,[['not_checked','Não conferido'],['present','Presente'],['absent','Ausente']])]));
 for(const f of [...Object.values(area),...Object.values(acc)])f.x.value='not_checked';
 const conf=input('Confirmo a vistoria e, na entrega, a retirada','checkbox','');
 form(ins,'Registrar vistoria sem fotos',[selection,phase,od,fuel,...Object.values(area),...Object.values(acc),conf],'Salvar vistoria',()=>run('inspection-save',{intakeId:value(selection),phase:value(phase),odometer:number(od),document:{areas:Object.fromEntries(opt(area).map(([k,f])=>[k,value(f)])),accessories:Object.fromEntries(opt(acc).map(([k,f])=>[k,value(f)])),confirmed:conf.x.checked,pickupConfirmed:value(phase)==='delivery',fuel:value(fuel),photoConsent:false},images:[]}));
 for(const i of d.inspections||[])ins.append(node('p',(intakes.find(x=>x.id===i.intakeId)?.code||'Entrada')+' · '+(i.phase==='receipt'?'Entrada conferida':'Entrega conferida')));
 }
 if(d.role==='owner'){
 const jobs=section(root,'Oficina e ordens de serviço'),history=latest(d.workshop,'intakeId'),people=latest(d.team.staff,'professionalId').filter(x=>x.active),labor=latest(d.team.labor,'assignmentId');
 for(const i of d.details.intakes){
  const event=history.find(x=>x.intakeId===i.id),q=event?.snapshot?.quote,o=event?.snapshot?.order,revision=event?.revision||0,row=node('article');row.className='auto-row';row.append(node('strong',o?.code||i.code),node('p',o?status[o.status]||o.status:q?q.status==='awaiting'?'Aguardando aceite':q.status==='approved'?'Aceito':'Recusado':'Aguardando orçamento'));
  const work=(action,extra={})=>run('workshop',{intakeId:i.id,revision,action,...extra});
  if(!o&&(!q||q.status!=='approved')){
   const items=[],add=()=>{const code=select('Item',opt(itemNames)),qty=input('Quantidade','number','1',{min:1,max:100}),price=input('Valor unitário R$','number','',{min:0.01,max:10000,step:0.01});code.x.value='service';items.push({code,qty,price});for(const f of [code,qty,price])editor.grid.append(f.field);};
   const editor=form(row,'Preparar orçamento',[],'Salvar orçamento',()=>work('quote',{items:items.map(i=>({code:value(i.code),qty:number(i.qty),unitCents:Math.round(number(i.price)*100)}))}));add();button(editor.details,'Adicionar item',()=>{if(items.length<8)add()});
  }
  if(q?.status==='awaiting'&&!o){button(row,'Aceite simulado',()=>{if(confirm('Registrar aceite fictício?'))work('approve')});button(row,'Recusa simulada',()=>work('reject'));}
  if(!o&&q?.status==='approved')button(row,'Abrir OS',()=>work('open'));
  if(o?.status==='waiting'){const bx=select('Box disponível',Array.from({length:d.details.unit.boxes},(_,i)=>[String(i+1),'Box '+(i+1)]));form(row,'Iniciar OS',[bx],'Iniciar serviço',()=>work('start',{box:number(bx)}));}
  if(o?.status==='working'){
   for(const [idx,item] of q.items.entries()){
    const t=node('div');t.append(node('p',(item.catalog?.title||itemNames[item.code])+' · '+(o.done[idx]?'Concluído':'Pendente')));
    const current=labor.find(x=>x.intakeId===i.id&&x.itemIndex===idx&&x.status!=='cancelled');
    if(!o.done[idx]&&!current){const person=select('Profissional',people.map(p=>[p.professionalId,p.label]));form(t,'Atribuir item',[person],'Atribuir',()=>{const p=people.find(x=>x.professionalId===value(person)),id=crypto.randomUUID();submit('labor',{id,assignmentId:id,unitId:d.unitId,intakeId:i.id,itemIndex:idx,professionalId:p.professionalId,professionalRevision:p.revision,revision:0,workshopRevision:revision,action:'assign'})});}
    if(!o.done[idx]&&(!current||current.status==='completed'))button(t,'Conferir item concluído',()=>work('task',{index:idx}));else if(current)t.append(node('p',status[current.status]||current.status));row.append(t);
   }
   if(o.done.every(Boolean))button(row,'Conferir e liberar retirada',()=>work('review'));
  }
  if(o?.status==='ready')button(row,'Confirmar entrega',()=>{if(confirm('Confirmar entrega fictícia, após a vistoria?'))work('deliver')});
  if(q)row.append(node('p','Orçamento: '+money(q.totalCents)));jobs.append(row);
 }
 const management=section(root,'Equipe'),num=input('Número fictício','number','',{min:1,max:999999}),role=select('Função',[['mechanic','Mecânico'],['assistant','Auxiliar'],['electrical','Elétrica'],['tires','Pneus'],['advisor','Consultor'],['other','Outro']]),hour=input('Custo estimado/hora (R$)','number','0',{min:0,max:10000,step:0.01});
 form(management,'Cadastrar profissional',[num,role,hour],'Cadastrar',()=>{const id=crypto.randomUUID();submit('team-save',{id,professionalId:id,unitId:d.unitId,revision:0,label:'Profissional fictício '+value(num),role:value(role),hourlyCents:Math.round(number(hour)*100)})});
 for(const p of latest(d.team.staff,'professionalId')){const r=node('div');r.className='auto-row';r.append(node('strong',p.label));button(r,p.active?'Inativar':'Reativar',()=>{if(confirm('Alterar disponibilidade do profissional?'))run('team-toggle',{professionalId:p.professionalId,revision:p.revision,active:!p.active})});management.append(r);}
 }
 if(d.role==='mechanic'){
 const sec=section(root,'Minhas tarefas');
 for(const x of d.entries){const r=node('article');r.className='auto-row';r.append(node('strong',x.code+' · '+x.title),node('p',status[x.status]||x.status));for(const [action,label] of (x.orderStatus==='working'?{assigned:[['start','Iniciar']],working:[['pause','Pausar'],['complete','Concluir']],paused:[['resume','Retomar'],['complete','Concluir']]}[x.status]||[]:[]))button(r,label,()=>run('labor',{assignmentId:x.assignmentId,revision:x.revision,workshopRevision:x.workshopRevision,action}));sec.append(r);}
 if(!d.entries.length)sec.append(node('p','Nenhum serviço atribuído.'));
 }
 if(d.role==='cashier'||d.role==='owner'){
 const sec=section(root,'Conferência para o Commerce');sec.append(node('p','Baixe o rascunho da OS. O recebimento acontece no Commerce, nunca nesta tela.'));
 const entries=d.role==='cashier'?d.entries:latest(d.workshop,'intakeId').filter(x=>['ready','delivered'].includes(x.snapshot?.order?.status)).map(x=>({intakeId:x.intakeId,code:x.snapshot.order.code,status:x.snapshot.order.status}));
 for(const x of entries){const r=node('article');r.className='auto-row';r.append(node('strong',x.code+' · '+status[x.status]));button(r,'Baixar rascunho financeiro',()=>download(x.intakeId));sec.append(r);}
 if(!entries.length)sec.append(node('p','Nenhuma OS liberada.'));
 }
}
