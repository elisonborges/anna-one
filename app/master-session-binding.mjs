// Browser session continuity guard. Server still validates JWT signature, audience and authorization.
import {CENTRAL_AUTH, bounded, jwtFrom, normalizeEmail} from './identity-flow-policy.mjs?v=3.0';
export function tokenSubject(token,now=Date.now()){
 if(typeof token!=='string'||!token.split('.').every(Boolean)||token.split('.').length!==3)return null;
 try{const p=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'),d=JSON.parse(atob(p.padEnd(Math.ceil(p.length/4)*4,'=')));
  return typeof d.sub==='string'&&d.sub.length>0&&Number.isFinite(d.exp)&&d.exp>now/1000+5?d.sub:null;
 }catch{return null}
}
const failure='Sessão central alterada, encerrada ou não confirmada. Abra novamente esta página pelo Portal.';
export function createBoundCredential({read,expectedSubject=null,onInvalidate=()=>{}}){
 let subject=expectedSubject,invalid=false,inFlight=null;
 const invalidate=()=>{if(!invalid){invalid=true;try{onInvalidate(failure)}catch{}}};
 async function get(){
  if(invalid)throw Error(failure);
  if(inFlight)return inFlight;
  inFlight=(async()=>{
   try{
    const result=await read();if(invalid)throw Error(failure);
    const token=typeof result==='string'?result:result?.token,id=tokenSubject(token);
    if(!id||(subject!==null&&subject!==id)||(typeof result==='object'&&result?.subject!==undefined&&result.subject!==id))throw Error(failure);
    subject=id;return token;
   }catch{invalidate();throw Error(failure)}
   finally{inFlight=null}
  })();return inFlight;
 }
 return {get,invalidate,subject:()=>subject,invalid:()=>invalid};
}
export async function freshCookieToken(authOrigin=CENTRAL_AUTH){
 const r=await fetch(authOrigin+'/token',{method:'GET',credentials:'include',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error(failure);const token=jwtFrom(await r.json());if(!token)throw Error(failure);return token;
}
export function sessionActor(response){
 if(!response||response.error)return null;
 const u=response?.data?.user||response?.data?.session?.user;
 if(!u||typeof u.id!=='string'||!u.id||!normalizeEmail(u.email))return null;
 return {id:u.id,email:normalizeEmail(u.email)};
}
export async function freshSdkToken(auth,expectedActor){
 const current=await bounded(auth.getSession()),actor=sessionActor(current);
 if(!actor||actor.id!==expectedActor.id||actor.email!==expectedActor.email)throw Error(failure);
 const s=current.data?.session;let t=s?.access_token||s?.token;
 if(tokenSubject(t))return {token:t,subject:actor.id};
 for(const k of ['getJWTToken','getJwtToken','token'])if(typeof auth[k]==='function'){
  try{const d=await bounded(auth[k]());t=jwtFrom(d)||d?.data?.session?.access_token||d?.data?.session?.token;if(tokenSubject(t))return {token:t,subject:actor.id};}catch{}
 }
 return {token:await freshCookieToken(),subject:actor.id};
}
export function watchSession(credential,win=window,doc=document){
 let bus=null;
 try{bus=new win.BroadcastChannel('anna-portal-session-v1');bus.onmessage=e=>{if(e.data==='signed-out')credential.invalidate()}}catch{}
 const recheck=()=>{if(!credential.invalid()&&credential.subject())void credential.get().catch(()=>{})};
 doc.addEventListener('visibilitychange',()=>{if(!doc.hidden)recheck()});
 win.addEventListener('pageshow',event=>{if(event.persisted)recheck()});
 return ()=>{try{bus?.close()}catch{}};
}
