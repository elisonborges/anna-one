const e=(tag,t)=>{const n=document.createElement(tag);if(t!==undefined)n.textContent=t;return n};
const fmt=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const day=s=>String(s).split('-').reverse().join('/');
const labels={active:'Link ativo',pending:'Aguardando aprovação',approved:'Agendamento aprovado',rejected:'Solicitação recusada',expired:'Link expirado',invalid:'Unidade desativada',revoked:'Link revogado'};
const categories={evaluation:'Avaliação',preventive:'Preventiva',tires:'Pneus',electrical:'Elétrica',parts:'Peças',other:'Outro'};
const button=(text,fn)=>{const b=e('button',text);b.type='button';b.onclick=fn;return b;};
export function bookingUi({getUnit,submit,submitLink,canWrite}){
 let generated=null,model=null;
 function clear(){generated=null;model=null;const root=document.getElementById('booking-admin');if(root)root.replaceChildren();}
 function render(data){
  model=data;const root=document.getElementById('booking-admin');if(!root)return;root.replaceChildren();
  const unit=getUnit();if(!unit||!Array.isArray(data?.bookingRequests)||!Array.isArray(data?.vehicles)){root.append(e('p','Solicitações indisponíveis. Atualize os dados.'));return;}
  root.append(e('h2','Solicitações de agendamento'),e('p','Gere um link privado de 24 horas para um veículo fictício. A pessoa escolhe o horário; a oficina confirma conforme disponibilidade. Não há envio automático.'));
  const vehicle=e('select');vehicle.setAttribute('aria-label','Veículo fictício');vehicle.append(new Option('Selecione o veículo',''));for(const v of data.vehicles)vehicle.append(new Option(v.plate,v.id));
  const consent=e('input');consent.type='checkbox';const label=e('label');label.append(consent,document.createTextNode(' Confirmo que é uma demonstração fictícia.'));
  const generate=button('Gerar link privado',async()=>{if(!canWrite()||!vehicle.value||!consent.checked)return;const unitId=unit.id,vehicleId=vehicle.value;generate.disabled=true;
   const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
   const tokenHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join('');
   const id=crypto.randomUUID();
   if(getUnit()?.id!==unitId||vehicle.value!==vehicleId||!canWrite())return;
   void submitLink('booking-link-issue',{id,unitId,vehicleId,tokenHash,consent:true},()=>{generated={id,unitId,url:new URL('/app/auto/agendamento/#chave='+token,location.origin).href};render(model);});
  });
  const controls=()=>{generate.disabled=!canWrite()||!vehicle.value||!consent.checked};vehicle.onchange=consent.onchange=controls;controls();
  root.append(vehicle,label,generate);
  if(generated?.unitId===unit.id&&data.bookingRequests.some(r=>r.id===generated.id&&r.status==='active')){
   const box=e('div');box.className='auto-private-link';const link=e('a','Abrir link de teste');link.href=generated.url;link.target='_blank';link.rel='noopener noreferrer';
   const field=e('input');field.readOnly=true;field.value=generated.url;field.setAttribute('aria-label','Link privado');box.append(e('p','Copie agora. O link não poderá ser recuperado nesta tela.'),field,button('Copiar link',async()=>{try{await navigator.clipboard.writeText(field.value)}catch{field.select()}}),link);root.append(box);
  }
  const list=e('div');for(const r of data.bookingRequests){const box=e('section');box.className='auto-private-link';const v=data.vehicles.find(v=>v.id===r.vehicleId);
   box.append(e('strong',(v?.plate||'Veículo fictício')+' · '+(labels[r.status]||'Indisponível')));
   if(r.day)box.append(e('p',day(r.day)+' às '+fmt(r.start)+' · '+(categories[r.category]||'Serviço')));
   if(r.status==='pending'){
    box.append(button('Aprovar horário',()=>{if(canWrite()&&confirm('Confirmar agendamento fictício?'))void submit('booking-decide',{id:r.id,unitId:unit.id,decision:'approved'});}),button('Recusar solicitação',()=>{if(canWrite()&&confirm('Recusar esta solicitação fictícia?'))void submit('booking-decide',{id:r.id,unitId:unit.id,decision:'rejected'});}));
   }
   if(!r.linkRevoked&&['active','pending','approved','rejected'].includes(r.status)){box.append(button('Revogar acesso ao link',()=>{if(canWrite()&&confirm('Revogar o link privado?')){generated=null;void submit('booking-link-revoke',{id:r.id,unitId:unit.id});}}));}
   list.append(box);
  }if(!data.bookingRequests.length)list.append(e('p','Nenhuma solicitação registrada.'));root.append(list);
  for(const b of root.querySelectorAll('button'))if(b!==generate&&!canWrite())b.disabled=true;
 }
 return {render,clear,controls:()=>{if(model)render(model)}};
}
