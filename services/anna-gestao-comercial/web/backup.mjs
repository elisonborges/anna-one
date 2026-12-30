// Binary container: random AES-256-GCM data key wrapped independently by two random recovery keys.
// No dependency, remote key service, passphrase reuse, or plaintext persistence.
const MAX=64*1024*1024,enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const MAGIC=enc.encode('ANNA-COMMERCE-BACKUP-V1\n');
const FORMAT='anna-commerce-backup-v1';
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const require=(x,m)=>{if(!x)throw Error(m)};
const b64=x=>btoa(String.fromCharCode(...x)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function un64(s){require(typeof s==='string'&&/^[A-Za-z0-9_-]+$/.test(s)&&s.length<=128,'Código ou cabeçalho inválido.');return Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0))}
const key=raw=>crypto.subtle.importKey('raw',raw,{name:'AES-GCM'},false,['encrypt','decrypt']);
const frame=h=>JSON.stringify({format:FORMAT,kind:h.kind,createdAt:h.createdAt});
const algo=(iv,aad)=>({name:'AES-GCM',iv,additionalData:enc.encode(aad),tagLength:128});
const equal=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
function code(raw){return 'AC1-'+b64(raw)}
function keyCode(s){require(typeof s==='string'&&/^AC1-[A-Za-z0-9_-]{43}$/.test(s.trim()),'Informe uma das duas chaves de recuperação completas.');const k=un64(s.trim().slice(4));require(k.length===32,'Chave inválida.');return k}
export async function createEncryptedBackup(raw,kind){
 require(raw instanceof Uint8Array&&raw.length>0&&raw.length<=MAX,'Cópia fora do limite de 64 MB.');
 require(['sqlite','demo-json'].includes(kind),'Formato de cópia inválido.');
 const dataKey=random(32),a=random(32),b=random(32),dataIV=random(12),header={format:FORMAT,kind,createdAt:new Date().toISOString(),dataIV:b64(dataIV),slots:[]};
 try{
  const dk=await key(dataKey),cipher=await crypto.subtle.encrypt(algo(dataIV,frame(header)+'|data'),dk,raw);
  for(const [i,k] of [a,b].entries()){let iv=random(12),wrapped=await crypto.subtle.encrypt(algo(iv,frame(header)+'|slot:'+i),await key(k),dataKey);header.slots.push({iv:b64(iv),wrapped:b64(new Uint8Array(wrapped))})}
  const h=enc.encode(JSON.stringify(header)),len=new Uint8Array(4);new DataView(len.buffer).setUint32(0,h.length,false);
  return {blob:new Blob([MAGIC,len,h,cipher],{type:'application/octet-stream'}),keys:[code(a),code(b)]};
 }finally{dataKey.fill(0);a.fill(0);b.fill(0)}
}
export async function decryptBackup(blob,recoveryKey,expectedKind){
 require(blob instanceof Blob&&blob.size>MAGIC.length+4+16&&blob.size<=MAX+4096,'Arquivo de cópia fora do limite.');
 let prefix=new Uint8Array(await blob.slice(0,MAGIC.length+4).arrayBuffer());
 require(equal(prefix.slice(0,MAGIC.length),MAGIC),'Arquivo não é uma cópia AnnA Commerce.');
 const len=new DataView(prefix.buffer).getUint32(MAGIC.length,false);require(len>0&&len<=2048&&blob.size>MAGIC.length+4+len+16,'Cabeçalho da cópia inválido.');
 let h;try{h=JSON.parse(dec.decode(await blob.slice(MAGIC.length+4,MAGIC.length+4+len).arrayBuffer()))}catch{throw Error('Cabeçalho da cópia inválido.')}
 require(h&&h.format===FORMAT&&['sqlite','demo-json'].includes(h.kind)&&typeof h.createdAt==='string'&&h.createdAt.length<=32&&Number.isFinite(Date.parse(h.createdAt))&&Array.isArray(h.slots)&&h.slots.length===2,'Formato incompatível.');
 require(h.kind===expectedKind,'Cópia de demonstração e banco local não são intercambiáveis.');
 const iv=un64(h.dataIV);require(iv.length===12,'Cabeçalho inválido.');
 const slots=h.slots.map(x=>({iv:un64(x.iv),wrapped:un64(x.wrapped)}));require(slots.every(x=>x.iv.length===12&&x.wrapped.length===48),'Cabeçalho inválido.');
 const rawKey=keyCode(recoveryKey);let unlocked;
 try{
  const k=await key(rawKey);
  for(const [i,slot] of slots.entries()){try{unlocked=new Uint8Array(await crypto.subtle.decrypt(algo(slot.iv,frame(h)+'|slot:'+i),k,slot.wrapped));break}catch{}}
  require(unlocked?.length===32,'Chave incorreta ou cópia danificada.');
  const cipher=await blob.slice(MAGIC.length+4+len).arrayBuffer();let raw;
  try{raw=new Uint8Array(await crypto.subtle.decrypt(algo(iv,frame(h)+'|data'),await key(unlocked),cipher))}catch{throw Error('Cópia danificada ou alterada.')}
  require(raw.length>0&&raw.length<=MAX,'Cópia fora do limite.');return {raw,kind:h.kind,createdAt:h.createdAt}
 }finally{rawKey.fill(0);unlocked?.fill(0)}
}
