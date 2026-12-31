// Private, point-in-time statement. No identity system or transport is implied.
const FORMAT='anna-commerce-private-statement-v1',MAX=256*1024,enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const rule=(v,m)=>{if(!v)throw Error(m)},b64=u=>btoa(Array.from(u,b=>String.fromCharCode(b)).join('')).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function un64(v,max){rule(typeof v==='string'&&v.length<=max&&/^[A-Za-z0-9_-]+$/.test(v),'Código ou arquivo inválido.');const raw=Uint8Array.from(atob(v.replaceAll('-','+').replaceAll('_','/').padEnd(Math.ceil(v.length/4)*4,'=')),x=>x.charCodeAt(0));rule(b64(raw)===v,'Código ou arquivo inválido.');return raw}
function amount(v){rule(Number.isSafeInteger(v)&&v>=0&&v<=10000000000,'Valor inválido no extrato.');return v}
function label(v){rule(typeof v==='string'&&v.trim()&&v.length<=150,'Identificação inválida.');return v.trim()}
function day(v){rule(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v)),'Data inválida.');return v}
function projection(value){
 rule(value?.version===1&&typeof value.at==='string'&&Number.isFinite(Date.parse(value.at))&&Array.isArray(value.items)&&value.items.length<=200,'Extrato inválido.');
 const items=value.items.map(x=>({origin:x.origin==='opening'?'opening':'sale',date:day(x.date),due:x.due?day(x.due):null,principal:amount(x.principal),paid:amount(x.paid),credited:amount(x.credited),balance:amount(x.balance)}));
 for(const x of items)rule(x.principal-x.paid-x.credited===x.balance&&x.balance>0,'Saldo de item inconsistente.');
 const balance=amount(value.balance);rule(items.reduce((n,x)=>n+x.balance,0)===balance,'Saldo incompleto. Solicite um extrato conferido.');
 return {version:1,at:value.at,store:label(value.store),customer:label(value.customer),balance,items};
}
export function makeStatement(account,store,at=new Date().toISOString()){
 rule(account&&!account.truncatedOpen&&Array.isArray(account.outstanding),'Conta incompleta. Não exporte um saldo parcial.');
 return projection({version:1,at,store,customer:account.customer?.name,balance:account.balance,items:account.outstanding.map(x=>({origin:x.origin,date:x.cutoff||x.at?.slice(0,10),due:x.due_on,principal:x.principal,paid:x.paid,credited:x.credited,balance:x.balance}))});
}
async function aes(raw,usage){return crypto.subtle.importKey('raw',raw,'AES-GCM',false,[usage])}
export async function encryptStatement(value){
 const plaintext=enc.encode(JSON.stringify(projection(value)));rule(plaintext.length<=MAX,'Extrato muito grande.');
 const secret=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12));
 try{const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(FORMAT)},await aes(secret,'encrypt'),plaintext));return {file:JSON.stringify({format:FORMAT,iv:b64(iv),ciphertext:b64(ciphertext)}),code:'AE1-'+b64(secret)}}finally{secret.fill(0);plaintext.fill(0)}
}
export async function decryptStatement(file,code){
 rule(typeof file==='string'&&file.length<=MAX*2&&typeof code==='string'&&/^AE1-[A-Za-z0-9_-]{43}$/.test(code.trim()),'Informe arquivo e código completos.');let h;
 try{h=JSON.parse(file)}catch{throw Error('Arquivo inválido.')}
 rule(h?.format===FORMAT&&Object.keys(h).length===3,'Arquivo de extrato inválido.');
 const iv=un64(h.iv,16),key=un64(code.trim().slice(4),43),cipher=un64(h.ciphertext,MAX*2);
 rule(iv.length===12&&key.length===32&&cipher.length>16&&cipher.length<=MAX+16,'Arquivo inválido.');
 let raw;try{raw=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:enc.encode(FORMAT)},await aes(key,'decrypt'),cipher));return projection(JSON.parse(dec.decode(raw)))}catch{throw Error('Código incorreto ou arquivo alterado.')}finally{key.fill(0);if(raw)raw.fill(0)}
}
