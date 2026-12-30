// Internal adapter contract. Caller MUST verify the bearer with Portal's issuer/JWKS/audience,
// then pass the verified subject; never construct identity or pilot ID from a request body.
import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
export const MODULE_CODE='anna-barber';
export const CONTEXT_SCOPE='barber-context-v1';
export async function resolveBarberContext(sql,verifiedSubject,pilotOrganizationId){
  if(!isUuid(verifiedSubject)||!isUuid(pilotOrganizationId))return null;
  const identity=await sql`SELECT id,"emailVerified" AS verified,COALESCE(banned,false) AS banned FROM neon_auth."user" WHERE id=${verifiedSubject}::uuid`;
  if(identity.length!==1||identity[0].verified!==true||identity[0].banned!==false)return null;
  const rows=await sql`SELECT i.id AS organization_id,i.name,
    EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=${verifiedSubject}::uuid) AS master,
    EXISTS(SELECT 1 FROM public.memberships mb
      JOIN business.master_effective_institution_modules im ON im.institution_id=mb.institution_id
      JOIN public.modules mo ON mo.id=im.module_id AND mo.code=${MODULE_CODE} AND mo.status='available'
      JOIN public.user_module_permissions up ON up.user_id=mb.user_id AND up.institution_id=mb.institution_id AND up.module_id=mo.id AND up.enabled=true
      WHERE mb.user_id=${verifiedSubject}::uuid AND mb.institution_id=i.id AND mb.active=true AND mb.role='institution_admin' AND im.enabled=true
       AND (i.parent_institution_id IS NULL OR EXISTS(SELECT 1 FROM public.institutions parent JOIN business.master_effective_institution_modules pim ON pim.institution_id=parent.id AND pim.module_id=mo.id WHERE parent.id=i.parent_institution_id AND parent.status='active' AND pim.enabled=true))) AS admin
    FROM public.institutions i WHERE i.id=${pilotOrganizationId}::uuid AND i.status='active'`;
  if(rows.length!==1)return null;const r=rows[0];
  if(r.master!==true&&r.admin!==true)return null;
  return Object.freeze({authenticated:true,scope:CONTEXT_SCOPE,subject:verifiedSubject.toLowerCase(),organizationId:String(r.organization_id).toLowerCase(),master:r.master===true,role:r.master===true?'master':'institution_admin'});
}
export function assertBarberScope(scope,organizationId){
 if(!scope||scope.authenticated!==true||scope.scope!==CONTEXT_SCOPE||!isUuid(scope.subject)||!isUuid(organizationId)||scope.organizationId!==organizationId.toLowerCase()||!(scope.master===true&&scope.role==='master'||scope.master===false&&scope.role==='institution_admin'))throw new Error('Acesso não autorizado');
 return scope.organizationId;
}
