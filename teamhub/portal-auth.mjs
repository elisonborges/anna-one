// Mirror the central Portal's JWT contract. This checks identity only;
// local role/tenancy is unchanged until the existing institution is reconciled.
import {decodeProtectedHeader,jwtVerify} from 'jose';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function unauthenticated(stage='token_format'){return Object.assign(new Error('Sessão inválida ou expirada.'),{status:401,authStage:stage});}
export function readBearer(value){
 const m=/^Bearer ([A-Za-z0-9_.-]+)$/i.exec(value||'');
 if(!m||m[1].length>8192||m[1].split('.').length!==3)throw unauthenticated();
 return m[1];
}
export async function verifyPortalIdentity(token,key,config){
 try{
  const header=decodeProtectedHeader(token);
  if(header.alg!=='EdDSA'||typeof header.kid!=='string'||!header.kid||header.crit||header.jwk||header.jku)throw unauthenticated('jwt_header');
  const requiredClaims=['sub','exp','iat'];
  const {payload}=await jwtVerify(token,key,{issuer:config.issuer,algorithms:['EdDSA'],requiredClaims,
   ...(config.audience?{audience:config.audience}:{})});
  const now=Math.floor(Date.now()/1000);
  if(typeof payload.sub!=='string'||!uuid.test(payload.sub)||
     !Number.isInteger(payload.iat)||!Number.isInteger(payload.exp)||
     payload.iat>now+30||payload.exp<=now||payload.exp<=payload.iat||payload.exp-payload.iat>900)throw unauthenticated('jwt_claim_window');
  return {subject:payload.sub, email:typeof payload.email==='string'?payload.email.trim().toLowerCase():null,
   emailVerified:payload.email_verified===true};
 }catch(e){
  if(e?.authStage)throw e;
  const stage=e?.code==='ERR_JWT_CLAIM_VALIDATION_FAILED'&&['iss','aud','sub','iat','exp','nbf'].includes(e.claim)?'jwt_claim_'+e.claim:({ERR_JWT_EXPIRED:'jwt_expired',ERR_JWS_SIGNATURE_VERIFICATION_FAILED:'jwt_signature',ERR_JWKS_NO_MATCHING_KEY:'jwt_key',ERR_JWKS_TIMEOUT:'jwks_timeout',ERR_JWKS_INVALID:'jwks_invalid',ERR_JWS_INVALID:'jwt_format'})[e?.code]||'jwt_verification';
  throw unauthenticated(stage);
 }
}
// Preserve HTTP distinctions for the Master integration; never infer authorization
// from a provider outage or malformed response.
export function masterStatusError(status){
 if(status===401)return {status:401,message:'Sessão do Portal inválida ou expirada. Entre novamente pelo Portal AnnA One.'};
 if(status===403)return {status:403,message:'Acesso Master não autorizado no Portal AnnA One.'};
 if(status===429||status>=500)return {status:503,message:'Autorização central temporariamente indisponível. Tente novamente.'};
 return {status:502,message:'Resposta inesperada do serviço de autorização do Portal AnnA One.'};
}
