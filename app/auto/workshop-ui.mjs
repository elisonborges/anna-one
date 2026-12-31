const L={evaluation:'Avaliação administrativa',service:'Mão de obra (simulação)',part:'Peça fictícia',tire:'Pneu fictício',other:'Outro item fictício'};
const Q={awaiting:'Aguardando decisão',approved:'Aceite simulado',rejected:'Recusado'};
const O={waiting:'Aguardando box',working:'Em execução',ready:'Pronto para retirada',delivered:'Entregue'};
const money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const $=id=>document.getElementById(id),e=(tag,t)=>{const x=document.createElement(tag);if(t!==undefined)x.textContent=t;return x};
function label(t,x){const l=e('label',t);l.append(x);return l}
function select(entries){const s=e('select');for(const [k,v] of entries)s.append(new Option(v,k));return s}
function button(t,fn,secondary=false){const b=e('button',t);b.type='button';if(secondary)b.className='secondary';b.onclick=fn;return b}
export function workshopUi({getUnit,submit,canWrite}){
 let state=null,events=[],current=null;
 const root=$('workshop-detail'),yard=$('workshop-yard'),choice=$('workshop-intake');
 function clear(){state=null;events=[];current=null;choice.replaceChildren();root.replaceChildren();yard.replaceChildren()}
 function latest(i){return events.filter(x=>x.intakeId===i).at(-1)}
 function render(s,es){
  state=s;events=es||[];
  const old=current,arr=s?.intakes||[];choice.replaceChildren(...arr.map(i=>new Option(i.code+' · '+(s.vehicles.find(v=>v.id===i.vehicleId)?.plate||'Veículo'),i.id)));
  current=arr.some(x=>x.id===old)?old:(arr[0]?.id||null);if(current)choice.value=current;paint();
 }
 function action(a,extra={}){const u=getUnit(),v=latest(current);if(!u?.active||!current||!canWrite())return;return submit({id:crypto.randomUUID(),unitId:u.id,intakeId:current,revision:v?.revision||0,action:a,...extra})}
 function paint(){
  const u=getUnit();root.replaceChildren();yard.replaceChildren();
  for(const i of state?.intakes||[]){const v=latest(i.id)?.snapshot;const row=e('article');row.className='auto-row';row.append(e('strong',i.code+' · '+(state.vehicles.find(x=>x.id===i.vehicleId)?.plate||'Veículo')),e('small',v?.order?O[v.order.status]+(v.order.box?' · Box '+v.order.box:''):(v?.quote?Q[v.quote.status]:'Aguardando orçamento')));yard.append(row)}
  if(!yard.childNodes.length)yard.append(e('p','Nenhuma entrada.'));
  const v=latest(current)?.snapshot||{},q=v.quote,o=v.order;
  if(!current){root.append(e('p','Registre a entrada na Recepção para começar.'));return}
  if(q){const h=e('h3','Orçamento nº '+q.number+' · '+Q[q.status]);root.append(h);const list=e('ul');for(const i of q.items)list.append(e('li',L[i.code]+' · '+i.qty+' × '+money(i.unitCents)));root.append(list,e('p','Total estimado: '+money(q.totalCents)));}
  if(!o&&q?.status!=='approved'&&(q?.number||0)<8){
   const f=e('form');f.className='auto-quote-form';const fieldset=e('fieldset');fieldset.append(e('legend','Itens do orçamento fictício'));const rows=e('div');fieldset.append(rows);
   function add(item={code:'service',qty:1,unitCents:5000}){if(rows.children.length>=8)return;const r=e('div');r.className='auto-quote-line';const code=select(Object.entries(L));code.value=item.code;const qty=e('input');qty.type='number';qty.min=1;qty.max=100;qty.value=item.qty;qty.required=true;const val=e('input');val.type='number';val.min='0.01';val.max='10000';val.step='0.01';val.value=(item.unitCents/100).toFixed(2);val.required=true;const rm=button('Remover item',()=>{if(rows.children.length>1)r.remove()},true);r.append(label('Item',code),label('Qtd.',qty),label('Valor unitário (R$)',val),rm);rows.append(r)}
   for(const item of q?.items||[{code:'service',qty:1,unitCents:5000}])add(item);
   fieldset.append(button('Adicionar item',()=>add(),true));f.append(fieldset);const save=e('button',q?'Salvar nova revisão':'Criar orçamento');save.type='submit';f.append(save);f.onsubmit=ev=>{ev.preventDefault();let items=[...rows.children].map(r=>{const [qty,val]=r.querySelectorAll('input');return {code:r.querySelector('select').value,qty:Number(qty.value),unitCents:Math.round(Number(val.value)*100)}});void action('quote',{items})};root.append(f);
  }
  if(q?.status==='awaiting'&&!o){const a=e('div');a.className='auto-actions';a.append(button('Simular aceite do cliente',()=>{if(confirm('Registrar apenas um aceite fictício, sem contato com cliente real?'))void action('approve')}),button('Simular recusa',()=>{if(confirm('Registrar recusa fictícia?'))void action('reject')},true));root.append(e('p','A decisão é simulada pelo Master. Não há link externo nem envio real.'),a)}
  if(q?.status==='approved'&&!o)root.append(button('Abrir ordem de serviço',()=>void action('open')));
  if(o){root.append(e('h3',o.code+' · '+O[o.status]));if(o.status==='waiting'){const box=select(Array.from({length:u.boxes},(_,i)=>[String(i+1),'Box '+(i+1)]));root.append(label('Box de execução',box),button('Iniciar execução',()=>void action('start',{box:Number(box.value)})))}
   if(o.status==='working'){const tasks=e('ul');tasks.className='auto-task-list';q.items.forEach((i,n)=>{const li=e('li');li.append(e('span',L[i.code]+' × '+i.qty+(o.done[n]?' — concluído':' — pendente')));if(!o.done[n])li.append(button('Concluir item '+(n+1),()=>void action('task',{index:n}),true));tasks.append(li)});root.append(e('p','Box '+o.box),tasks);const b=button('Registrar conferência e liberar retirada',()=>{if(confirm('Confirmar conferência administrativa fictícia?'))void action('review')});b.dataset.requiresComplete=String(!o.done.every(Boolean));root.append(b)}
   if(o.status==='ready')root.append(button('Confirmar entrega',()=>{if(confirm('Registrar entrega fictícia sem pagamento?'))void action('deliver')}));
  }
  const hist=e('details');hist.append(e('summary','Histórico de revisões e etapas'));for(const event of events.filter(x=>x.intakeId===current)){const line=e('p','Rev. '+event.revision+' · '+(event.action==='quote'?'Orçamento nº '+event.snapshot.quote.number+' · '+money(event.snapshot.quote.totalCents):({approve:'Aceite simulado',reject:'Recusa simulada',open:'OS aberta',start:'Execução iniciada',task:'Item concluído',review:'Conferência administrativa',deliver:'Entrega registrada'}[event.action]))+' · '+new Date(event.createdAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'}));hist.append(line)}root.append(hist);
  controls()
 }
 function controls(){for(const x of root.querySelectorAll('button,input,select'))x.disabled=!canWrite()||x.dataset.requiresComplete==='true';choice.disabled=!state?.intakes?.length}
 choice.onchange=()=>{current=choice.value;paint()};
 return {render,controls,clear};
}
