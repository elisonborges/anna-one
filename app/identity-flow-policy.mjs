// UI guards only. Neon Auth and the central Worker remain authoritative.
export const CENTRAL_AUTH='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth';
export const CENTRAL_WORKER='https://anna-one-auditoria.elisonborg.workers.dev';
export const normalizeEmail=value=>typeof value==='string'?value.trim().toLowerCase():'';
export const validEmail=value=>{const s=normalizeEmail(value);return s.length>0&&s.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);};
export const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export const professionalToken=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export const recoveryToken=value=>typeof value==='string'&&value.length>=8&&value.length<=512&&/^[A-Za-z0-9._~-]+$/.test(value);
export function singleParam(params,key,validator){
 const vals=params.getAll(key);if(!vals.length)return {present:false,value:null,valid:true};if(vals.length!==1||!validator(vals[0]))return {present:true,value:null,valid:false};return {present:true,value:vals[0],valid:true};
}
export function userOf(response){
 if(!response||response.error)return null;
 const u=response.user||response.data?.user||response.data?.session?.user||response.session?.user;
 return u&&validEmail(u.email)?u:null;
}
export function sessionState(response,expected){
 const u=userOf(response);if(!u)return 'none';if(expected&&normalizeEmail(u.email)!==normalizeEmail(expected))return 'wrong';return u.emailVerified===true?'ready':'unverified';
}
export function jwtFrom(d){
 const s=typeof d==='string'?d:d?.token||d?.data?.token||d?.data?.jwt||d?.access_token||d?.data?.access_token;
 return typeof s==='string'&&s.split('.').length===3&&s.split('.').every(Boolean)?s:null;
}
const nonempty=x=>typeof x==='string'&&x.trim().length>0&&x.length<=300;
export function professionalInvitation(d){
 const x=d?.invitation;if(!x||!validEmail(x.email)||!nonempty(x.institution_name)||!nonempty(x.display_name)||!['teacher','manager','technician'].includes(x.requested_role))throw Error('Convite indisponível ou incompleto. Solicite a conferência à organização.');
 return {email:normalizeEmail(x.email),institution_name:x.institution_name,display_name:x.display_name,requested_role:x.requested_role};
}
export function institutionInvitation(d){
 const x=d?.invitation;if(!x||!validEmail(x.email)||!nonempty(x.institution_name)||!['signup','signin','verify','complete'].includes(x.next_step))throw Error('Convite institucional indisponível ou expirado. Solicite a conferência à organização.');
 return {email:normalizeEmail(x.email),institution_name:x.institution_name,display_name:nonempty(x.display_name)?x.display_name:'',next_step:x.next_step};
}
export function authenticatedInstitutionInvitation(d,id,expected){
 const x=d?.invitation;return !!x&&uuid(x.id)&&x.id.toLowerCase()===id.toLowerCase()&&normalizeEmail(x.email)===expected.email&&x.institution_name===expected.institution_name;
}
export function masterInvitation(d,user){
 const x=d?.invitation;if(!x||!user||!uuid(x.id)||!validEmail(x.email)||normalizeEmail(x.email)!==normalizeEmail(user.email)||!Number.isFinite(Date.parse(x.expires_at)))return null;
 return {id:x.id,email:normalizeEmail(x.email),expires_at:x.expires_at};
}
export function sameInvitation(a,b,kind){
 if(!a||!b)return false;
 if(kind==='professional')return a.email===b.email&&a.institution_name===b.institution_name&&a.display_name===b.display_name&&a.requested_role===b.requested_role;
 if(kind==='institution')return a.email===b.email&&a.institution_name===b.institution_name&&a.display_name===b.display_name;
 return kind==='master'&&a.id===b.id&&a.email===b.email&&a.expires_at===b.expires_at;
}
export function authKind(error){
 const code=String(error?.code||error?.error?.code||'').toUpperCase(),status=Number(error?.status||error?.statusCode||0),message=String(error?.message||error?.error?.message||'');
 if(status===429||code.includes('RATE_LIMIT')||/too many requests/i.test(message))return 'rate';
 if(code==='EMAIL_NOT_VERIFIED'||/email.not.verified|email.*verif|verif.*email/i.test(message))return 'verify';
 if(code==='USER_ALREADY_EXISTS'||/user already exists|already registered|already exists/i.test(message))return 'existing';
 if(code==='USER_NOT_FOUND'||code==='EMAIL_NOT_FOUND'||/user not found|email not found/i.test(message))return 'unknown';
 if(code==='INVALID_OTP'||/invalid otp|otp.*expired/i.test(message))return 'otp';
 if(error instanceof TypeError||status>=500||code==='TIMEOUT'||code==='NETWORK_ERROR')return 'network';
 return 'other';
}
export const neutralRecovery='Se a conta estiver cadastrada, você receberá um e-mail com instruções. Confira também o spam.';
export function recoveryFeedback(error){const k=authKind(error);return k==='unknown'?neutralRecovery:k==='rate'?'Muitas tentativas. Aguarde antes de solicitar novamente.':'Não foi possível confirmar a solicitação agora. Aguarde e confira sua caixa de entrada antes de tentar novamente.';}
export function inviteFeedback(error,action){
 const k=authKind(error);
 if(k==='rate')return 'Muitas tentativas. Aguarde antes de solicitar outro código ou tentar novamente.';
 if(k==='otp')return 'Código inválido ou expirado. Solicite outro e use apenas o mais recente.';
 if(k==='network')return 'Resultado não confirmado. Confira a sessão ou a situação do convite antes de repetir.';
 if(action==='signin')return 'Não foi possível entrar. Confira os dados ou utilize a recuperação de senha.';
 if(action==='signup')return 'Não foi possível confirmar a criação da conta. Se já possui uma conta, entre ou recupere a senha.';
 return 'Não foi possível concluir a operação. Confira o convite e a sessão antes de tentar novamente.';
}
export function bounded(promise,ms=15000){return new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Object.assign(Error('Tempo excedido'),{code:'TIMEOUT'})),ms);Promise.resolve(promise).then(x=>{clearTimeout(t);resolve(x)},e=>{clearTimeout(t);reject(e)});});}
export function safeProfessionalLink(value){
 try{const u=new URL(value);return u.origin==='https://annaone.com.br'&&u.pathname==='/app/convite-profissional.html'&&!u.username&&!u.password&&!u.search&&professionalToken(u.hash.slice(1))?u.href:null;}catch{return null;}
}
export function validImportRows(rows){
 if(!Array.isArray(rows)||rows.length<1||rows.length>500)throw Error('Selecione de 1 a 500 profissionais.');
 const seen=new Set();
 for(const row of rows){const email=normalizeEmail(row?.email);if(!validEmail(email)||!nonempty(row?.name)||!['teacher','manager','technician'].includes(row?.role))throw Error('Confira nome, e-mail e perfil de cada linha.');
  if(seen.has(email))throw Error('E-mail duplicado neste lote. Mantenha uma única linha por pessoa nesta organização.');seen.add(email);}
 return rows.map(r=>({...r,email:normalizeEmail(r.email)}));
}
export function validateImportPreview(requested,answer){
 const rows=answer?.rows;if(!Array.isArray(rows)||rows.length!==requested.length)throw Error('Prévia incompleta. Não é seguro continuar.');
 const expected=new Map(requested.map(r=>[normalizeEmail(r.email),r.role])),seen=new Set();
 for(const r of rows){const email=normalizeEmail(r?.email);if(!expected.has(email)||seen.has(email)||expected.get(email)!==r.requested_role||!['linked','pending','new_request','conflict'].includes(r.result))throw Error('A prévia não corresponde ao lote solicitado.');seen.add(email);}
 return {conflicts:rows.some(r=>r.result==='conflict'),newCount:rows.filter(r=>r.result==='new_request').length};
}
