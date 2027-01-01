const $=id=>document.getElementById(id);
let token=location.hash.match(/^#chave=([a-f0-9]{64})$/)?.[1]||null,busy=false,slots=[];
history.replaceState(null,'',location.pathname);
const day=s=>String(s).split('-').reverse().join('/'),time=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const status={pending:'Pedido recebido. Aguarde a confirmação da oficina.',approved:'Agendamento confirmado pela oficina.',rejected:'A oficina não confirmou o pedido.'};
async function call(action,p){
 const r=await fetch('https://anna-auto.elisonborg.workers.dev/v1/booking/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,...p}),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
 if(r.status===404){token=null;throw Error('Link indisponível. Solicite um novo à oficina.');}
 if(!r.ok)throw Error(r.status===409?'Horário indisponível ou pedido já enviado. Atualize a situação.':'Não foi possível consultar. Tente novamente.');return r.json();
}
function times(){$('slot').replaceChildren(...slots.filter(s=>s.day===$('day').value).map(s=>new Option(time(s.start),String(s.start))));$('submit').disabled=!$('slot').value;}
async function load(){
 if(busy)return;$('booking').hidden=true;$('retry').hidden=true;
 if(!token){$('message').textContent='Link indisponível. Solicite um novo à oficina.';return;}
 busy=true;$('message').textContent='Consultando horários…';
 try{const d=await call('view',{}),b=d.booking;if(d.pilot!==true||!b||!Number.isFinite(Date.parse(d.expiresAt))||!Array.isArray(d.slots)||d.slots.length>140)throw Error('Consulta não confirmada.');
 $('expiry').textContent='Link válido até '+new Date(d.expiresAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'});
 if(b.status==='active'){slots=d.slots.filter(s=>typeof s.day==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(s.day)&&Number.isInteger(s.start)&&s.start>=480&&s.start<=1050&&s.start%30===0);
 $('day').replaceChildren(...[...new Set(slots.map(s=>s.day))].map(s=>new Option(day(s),s)));times();$('booking').hidden=!slots.length;
 $('message').textContent=slots.length?'Selecione um serviço, dia e horário.':'Sem horários disponíveis nos próximos sete dias.';}
 else if(Object.hasOwn(status,b.status)&&typeof b.day==='string'&&Number.isInteger(b.start))$('message').textContent=status[b.status]+' '+day(b.day)+' às '+time(b.start)+'.';
 else throw Error('Consulta não confirmada.');}
 catch(e){$('message').textContent=e.message;}finally{busy=false;$('retry').hidden=!token;}
}
$('day').onchange=times;$('retry').onclick=()=>void load();
$('booking').onsubmit=async ev=>{ev.preventDefault();if(busy||!token||!$('slot').value)return;busy=true;$('booking').hidden=true;
 try{const d=await call('request',{category:$('category').value,day:$('day').value,start:Number($('slot').value)});if(d.pilot!==true||d.saved!==true||!Object.hasOwn(status,d.status))throw Error('Pedido não confirmado.');$('message').textContent=status[d.status];}
 catch(e){$('message').textContent=e.message;}finally{busy=false;$('retry').hidden=!token;}
};void load();
