'use strict';
function protocolFilter(p){const v=(p.get('protocol')||'').trim().toUpperCase();if(v&&!/^[A-Z0-9_-]{1,80}$/.test(v))throw Error('invalid protocol');return v||null;}
function queueFilters(url,technical){
 const p=new URL(url||'/', 'http://localhost').searchParams;
 if(!p.has('page')&&!p.has('protocol'))return null; // compatibility for already-loaded older clients
 const page=Number(p.get('page')||1);
 if(!Number.isInteger(page)||page<1||page>1000000)throw Error('invalid page');
 const f=(name,allowed)=>{const v=p.get(name)||'all';if(!allowed.includes(v))throw Error('invalid filter');return v;};
 return [page,f('assignment',technical?['all','available','mine']:['all']),f('status',['all','open','in_progress','pending','resolved','closed']),f('priority',['all','low','normal','high']),f('sla',['all','not_configured','pending','overdue','met','late']),protocolFilter(p),f('mode',['all','real','test'])];
}
module.exports={queueFilters,protocolFilter};
