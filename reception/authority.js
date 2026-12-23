const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class AccessError extends Error{constructor(status,message){super(message);this.status=status}}
export const uuid=x=>typeof x==='string'&&UUID.test(x);
export function createAuthority(centralPool,verify=async token=>{
 const response=await fetch('https://anna-one-auditoria.elisonborg.workers.dev/v1/auth/verify',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(8000),redirect:'error',cache:'no-store'});
 if(response.status===401||response.status===403)throw new AccessError(401,'Sessão inválida. Entre pelo Portal.');
 if(!response.ok)throw new AccessError(503,'Autoridade central indisponível');
 const data=await response.json();if(data.authenticated!==true||!uuid(data.user_id))throw new AccessError(401,'Sessão inválida');
 return data.user_id.toLowerCase();
}){
 return {
 async identity(req){const token=req.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];if(!token||token.length>8192)throw new AccessError(401,'Entre pelo Portal AnnA One');
  try{return await verify(token)}catch(e){if(e instanceof AccessError)throw e;throw new AccessError(503,'Autoridade central indisponível')}},
 async contexts(id,org=null){if(!uuid(id)||(org!==null&&!uuid(org)))throw new AccessError(400,'Organização inválida');
  try{const r=await centralPool.query('SELECT * FROM anna_reception_authority.context_v1($1::uuid,$2::uuid)',[id,org]);return r.rows.map(x=>{if(!uuid(x.organization_id)||typeof x.user_name!=='string'||typeof x.organization_name!=='string'||typeof x.is_master!=='boolean'||(org&&x.organization_id!==org))throw Error('authority_mismatch');return x})}catch{throw new AccessError(503,'Autoridade institucional indisponível')}},
 async candidate(actor,org,email){try{const r=await centralPool.query('SELECT * FROM anna_reception_authority.staff_candidate_v1($1,$2,$3)',[actor,org,email]);return r.rows[0]||null}catch{throw new AccessError(503,'Consulta de usuários indisponível')}}
 };
}
