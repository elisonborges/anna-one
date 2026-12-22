(function(root){'use strict';
function issue(batch,now){
 if(!batch||!Array.isArray(batch.grants))throw Error('Lote indisponível.');
 const g=batch.grants.find(x=>x.status==='reserved'&&!x.issuedAt&&new Date(x.allocated_at)<=now&&now<=new Date(x.expires_at));
 if(!g)throw Error('Sem reserva válida. Utilize a alternativa em papel e procure a administração.');
 g.issuedAt=now.toISOString();return g;
}
function merge(batch,remote){
 const g=batch.grants.find(x=>x.id===remote.id);if(!g)throw Error('Reserva não pertence ao lote.');
 if((remote.status==='discarded'||remote.status==='manual_closed'&&new Date(remote.local_issued_at).toISOString()!==g.issuedAt)&&g.issuedAt){g.conflict='Reserva emitida localmente mas descartada no servidor. Procure a administração.';return g}
 Object.assign(g,remote);g.conflict=null;return g
}
function pending(batch){return (batch?.grants||[]).filter(g=>g.status==='reserved'&&g.issuedAt)}
function available(batch,now){return (batch?.grants||[]).filter(g=>g.status==='reserved'&&!g.issuedAt&&new Date(g.allocated_at)<=now&&now<=new Date(g.expires_at))}
const api={issue,merge,pending,available};if(typeof module!=='undefined')module.exports=api;else root.FlowContingency=api;
})(typeof globalThis!=='undefined'?globalThis:this);
