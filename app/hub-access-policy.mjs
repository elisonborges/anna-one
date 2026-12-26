// Read-only Hub presentation policy. Every module still validates access on its server.
const nonempty=value=>typeof value==='string'&&value.trim().length>0;
const normalize=value=>String(value??'').trim().toLocaleLowerCase('pt-BR');
const dedicated=new Set(['service-desk','service desk','anna service desk','anna-analytics','anna analytics']);
const roles={institution_admin:'Administrador Institucional',manager:'Coordenador',teacher:'Professor',technician:'Técnico'};
export function masterConfirmed(payload){
 return payload?.authenticated===true&&payload.admin_authorized===true;
}
export function institutionContext(payload){
 if(!payload||typeof payload.authorized!=='boolean'||!Array.isArray(payload.institutions)||!Array.isArray(payload.modules))return null;
 if(payload.authorized!==true)return {institutions:[],modules:[],adminIds:[],label:'Conta autenticada · sem vínculo institucional ativo'};
 if(!payload.institutions.length||payload.institutions.some(i=>!i||!nonempty(i.id)||!nonempty(i.name)||!nonempty(i.role)))return null;
 const seen=new Set(),institutions=[];
 for(const i of payload.institutions){if(seen.has(i.id))return null;seen.add(i.id);institutions.push({id:i.id,name:i.name,role:i.role});}
 const modules=payload.modules.filter(m=>{
  const name=typeof m==='string'?m:m?.name,code=typeof m==='object'?m?.code:null;
  if(dedicated.has(normalize(code))||dedicated.has(normalize(name)))return false;
  return nonempty(code)||nonempty(name);
 });
 const adminIds=institutions.filter(i=>i.role==='institution_admin').map(i=>i.id);
 const label=institutions.length===1?(roles[institutions[0].role]||'Usuário')+' · '+institutions[0].name:
  institutions.length+' instituições vinculadas'+(adminIds.length?' · Administração em '+adminIds.length:'')+' · confira a instituição no módulo';
 return {institutions,modules,adminIds,label};
}
export function withDedicatedModule(list,code,authorized){
 const next=list.filter(m=>normalize(typeof m==='string'?m:m?.code) !== code);
 if(authorized===true&&code==='service-desk')next.push({code,name:'Service Desk'});
 if(authorized===true&&code==='anna-analytics')next.push({code,name:'AnnA Analytics'});
 return next;
}
export function analyticsConfirmed(scope){
 return scope?.authenticated===true&&scope.master===false&&Array.isArray(scope.institutions)&&scope.institutions.some(i=>nonempty(i?.id)&&['institution_admin','consultation'].includes(i.role)&&i.permissions?.report===true);
}
