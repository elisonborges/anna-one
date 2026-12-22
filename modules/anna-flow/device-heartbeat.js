(()=>{'use strict';
let busy=false,closed=false;
async function heartbeat(){
 if(busy||closed||document.hidden)return;
 let d;try{d=JSON.parse(localStorage.getItem('annaFlowDevice')||'null')}catch{return}
 if(!d||d.status!=='active'||!['totem','recepcao','terminal'].includes(d.kind)||typeof d.credential!=='string'||!/^fd_[a-f0-9]{64}$/.test(d.credential))return;
 busy=true;
 try{const r=await fetch('/api/device/me',{headers:{'X-Flow-Device':d.credential},cache:'no-store',referrerPolicy:'no-referrer'});if(r.status===401||r.status===403)closed=true}catch{}finally{busy=false}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)heartbeat()});
setInterval(heartbeat,60000);heartbeat();
})();
