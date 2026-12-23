// Conservative reconciliation: suggestions only, never automatic merges.
export function normalizeIdentifier(value){return typeof value==='string'?value.trim().toUpperCase():'';}
export function reconcile(input,candidates){
 const p=normalizeIdentifier(input.patrimony),s=normalizeIdentifier(input.serial);
 const matches=candidates.filter(c=> (p&&p===normalizeIdentifier(c.patrimony))||(s&&s===normalizeIdentifier(c.serial)));
 return {decision:matches.length===0?'new':'review',candidateIds:matches.map(c=>c.id)};
}
export function previewImport(rows,existing=[]){
 if(!Array.isArray(rows)||rows.length>1000)throw new Error('invalid_batch');
 const seen=new Set();
 return rows.map((row,index)=>{
 const p=normalizeIdentifier(row?.patrimony),name=typeof row?.name==='string'?row.name.trim():'',category=typeof row?.category==='string'?row.category.trim():'';
 const duplicate=Boolean(p&&seen.has(p));if(p)seen.add(p);
 const match=reconcile(row??{},existing);
 return {row:index+1,status:!name||name.length>200||!category||category.length>100?'invalid':duplicate||match.decision==='review'?'review':'ready',candidateIds:match.candidateIds};
 });
}
