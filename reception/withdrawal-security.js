import {createHmac,timingSafeEqual} from 'node:crypto';
export const reasons=Object.freeze(['solicitacao_responsavel','alteracao_documental','seguranca','outro']);
export function validDate(x){
 if(x===null||x===undefined||x==='')return null;
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))throw Error('invalid_date');
 const d=new Date(x+'T00:00:00Z');if(!Number.isFinite(d.valueOf())||d.toISOString().slice(0,10)!==x||x<'2000-01-01'||x>'2100-12-31')throw Error('invalid_date');return x;
}
export function validity(from,to){
 const a=validDate(from),b=validDate(to);if(a&&b&&a>b)throw Error('invalid_date_range');return [a,b];
}
export function proofFactory(secret,clock=()=>Date.now()){
 const sig=x=>createHmac('sha256',secret).update('reception-validation-v1:'+x).digest('base64url');
 return {
 issue({id,org,actor,hash,revision}){const data=Buffer.from(JSON.stringify({id,org,actor,hash,revision:String(revision),expires:clock()+120000})).toString('base64url');return data+'.'+sig(data)},
 read(token,{org,actor,hash}){
  if(typeof token!=='string'||token.length>2048)return null;
  const parts=token.split('.');if(parts.length!==2)return null;
  try{const [data,signature]=parts,a=Buffer.from(signature,'base64url'),b=Buffer.from(sig(data),'base64url');if(a.length!==b.length||!timingSafeEqual(a,b))return null;const x=JSON.parse(Buffer.from(data,'base64url').toString('utf8'));if(x.org!==org||x.actor!==actor||x.hash!==hash||typeof x.expires!=='number'||x.expires<=clock()||x.expires>clock()+120000)return null;return x}catch{return null}
 }
 };
}
export function attemptLimiter({limit=20,window=60000,max=4096,clock=()=>Date.now()}={}){
 const attempts=new Map();return key=>{
  const now=clock();if(attempts.size>=max){for(const [k,v] of attempts)if(v.until<=now)attempts.delete(k);if(attempts.size>=max&&!attempts.has(key))return false}
  let row=attempts.get(key);if(!row||row.until<=now){row={until:now+window,n:0};attempts.set(key,row)}return ++row.n<=limit;
 };
}
