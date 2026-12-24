// Shared pure reference contract; no executable entry point or database dependencies.
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID=/^[1-9][0-9]{0,17}$/;
export const actions={flow:new Set(['portal_institution_projected','display_screen_link','display_screen_revoked','issue','call','finish']),display:new Set(['credential_created','paired','rebound','revoked'])};
const allowedKeys=new Set(['source','source_id','action','occurred_at','institution_id','actor_id']);
export const integer=v=>{const s=String(v);if(!/^\d{1,18}$/.test(s))throw Error('invalid cursor');return BigInt(s)};
export function normalizeBatch(rows,scope){
 if(!Array.isArray(rows)||rows.length>100)throw Error('invalid batch');
 let previous=integer(scope.cursor_id);previous=previous>50n?previous-50n:0n;
 return rows.map(r=>{
  if(!r||typeof r!=='object'||Object.keys(r).some(k=>!allowedKeys.has(k))||r.source!==scope.source||r.institution_id!==scope.institution_id||!actions[r.source]?.has(r.action)||!ID.test(String(r.source_id))||(r.actor_id!==null&&!UUID.test(r.actor_id||'')))throw Error('invalid reference');
  const id=BigInt(r.source_id);if(id<=previous)throw Error('invalid source order');previous=id;
  const d=new Date(r.occurred_at);if(!Number.isFinite(d.getTime()))throw Error('invalid timestamp');
  return {source:r.source,source_id:String(r.source_id),action:r.action,occurred_at:d.toISOString(),institution_id:r.institution_id,actor_id:r.actor_id};
 });
}
