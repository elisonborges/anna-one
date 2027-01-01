// Offline homologation only. No HTTP endpoints, production credentials or financial mutations.
import {DatabaseSync} from 'node:sqlite';
import {createHash,createPublicKey,sign,verify} from 'node:crypto';
import {inspectDraft} from '../../services/anna-gestao-comercial/web/commercial-draft.mjs';
const require=(ok,message)=>{if(!ok)throw Error(message)};
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys;
const canonical=x=>JSON.stringify(x);
const digest=x=>createHash('sha256').update(canonical(x)).digest('hex');
const utf=x=>Buffer.from(canonical(x));
export const fingerprint=k=>createHash('sha256').update((k.type==='public'?k:createPublicKey(k)).export({type:'spki',format:'der'})).digest('hex');
export const seal=(x,key)=>sign(null,utf(x),key).toString('base64');
const signed=(x,s,k)=>typeof s==='string'&&s.length===88&&verify(null,utf(x),k,Buffer.from(s,'base64'));
const modules=['anna-barber','anna-food','anna-auto'];
const maxWindow=30*60*1000;
const nonPosting={status:'preview_only',canPost:false,paymentStatus:'not_registered',fiscalStatus:'not_issued'};
const recordId=d=>{
 const prefix=d.source+':';
 const suffix=d.idempotencyKey.slice(prefix.length).split(':');
 require(uuid(suffix[0]),'Identificador de origem inválido.');
 require(d.source==='anna-food'?suffix.length===1:suffix.length===2&&/^[1-9][0-9]{0,9}$/.test(suffix[1]),'Revisão de origem inválida.');
 return suffix[0];
};
function transaction(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}
}
export class BridgeLab{
 // Trusted catalogue is provided by the isolated lab operator, never by an imported file.
 constructor(path,{organizationId,masterKey,sources,targets,clock=Date.now}){
  require(uuid(organizationId)&&sources.length&&targets.length,'Catálogo fictício necessário.');
  this.org=organizationId;this.master=masterKey;this.sources=sources;this.targets=targets;this.clock=clock;
  this.db=new DatabaseSync(path);this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS bindings(id TEXT PRIMARY KEY,source TEXT NOT NULL,org TEXT NOT NULL,unit TEXT NOT NULL,target TEXT NOT NULL,installation TEXT NOT NULL,revision INTEGER NOT NULL,expires INTEGER NOT NULL,contract TEXT NOT NULL,active INTEGER NOT NULL CHECK(active IN(0,1)),UNIQUE(source,org,unit,revision));
   CREATE UNIQUE INDEX IF NOT EXISTS active_origin ON bindings(source,org,unit) WHERE active=1;
   CREATE TABLE IF NOT EXISTS inbox(source TEXT NOT NULL,org TEXT NOT NULL,unit TEXT NOT NULL,record_id TEXT NOT NULL,source_key TEXT NOT NULL UNIQUE,binding_id TEXT NOT NULL REFERENCES bindings(id),payload_hash TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(source,org,unit,record_id));
   CREATE TABLE IF NOT EXISTS audit(sequence INTEGER PRIMARY KEY,kind TEXT NOT NULL,binding_id TEXT NOT NULL,at INTEGER NOT NULL);`);
 }
 close(){this.db.close()}
 catalog(c){
  require(exact(c,'expiresAt,id,installationId,issuedAt,mode,organizationId,revision,schema,source,sourceKeyHash,sourceUnitId,targetKeyHash,targetUnitId')&&c.schema==='anna.commercial.lab-binding.v1'&&c.mode==='synthetic-review'&&c.organizationId===this.org&&uuid(c.id)&&modules.includes(c.source)&&uuid(c.sourceUnitId)&&uuid(c.targetUnitId)&&uuid(c.installationId)&&integer(c.revision)&&integer(c.issuedAt)&&integer(c.expiresAt)&&c.expiresAt>c.issuedAt&&c.expiresAt-c.issuedAt<=maxWindow,'Vínculo fictício inválido.');
  const source=this.sources.find(s=>s.source===c.source&&s.organizationId===c.organizationId&&s.unitId===c.sourceUnitId&&s.active===true);
  const target=this.targets.find(t=>t.organizationId===c.organizationId&&t.unitId===c.targetUnitId&&t.installationId===c.installationId&&t.active===true);
  require(source&&target&&c.sourceKeyHash===fingerprint(source.key)&&c.targetKeyHash===fingerprint(target.key),'Origem, destino ou chave não consta no catálogo autorizado.');
  return {source,target};
 }
 approve(c,proof){
  const {source,target}=this.catalog(c);
  require(exact(proof,'master,source,target')&&signed(c,proof.master,this.master)&&signed(c,proof.source,source.key)&&signed(c,proof.target,target.key),'Aceite bilateral e autorização Master obrigatórios.');
  return transaction(this.db,()=>{
   const now=this.clock();require(c.issuedAt<=now&&now<c.expiresAt,'Vínculo fora da validade.');
   const latest=this.db.prepare('SELECT max(revision) AS n FROM bindings WHERE source=? AND org=? AND unit=?').get(c.source,this.org,c.sourceUnitId).n;
   require(c.revision===(latest??0)+1,'Revisão de vínculo divergente.');
   this.db.prepare('UPDATE bindings SET active=0 WHERE source=? AND org=? AND unit=? AND active=1').run(c.source,this.org,c.sourceUnitId);
   this.db.prepare('INSERT INTO bindings VALUES(?,?,?,?,?,?,?,?,?,1)').run(c.id,c.source,this.org,c.sourceUnitId,c.targetUnitId,c.installationId,c.revision,c.expiresAt,canonical(c));
   this.db.prepare('INSERT INTO audit(kind,binding_id,at) VALUES(?,?,?)').run('binding_approved',c.id,now);
   return {...nonPosting,bindingId:c.id,revision:c.revision};
  });
 }
 revoke(action,signature){
  require(exact(action,'bindingId,organizationId,revision,schema')&&action.schema==='anna.commercial.lab-revoke.v1'&&action.organizationId===this.org&&uuid(action.bindingId)&&signed(action,signature,this.master),'Revogação Master inválida.');
  return transaction(this.db,()=>{
   const r=this.db.prepare('UPDATE bindings SET active=0 WHERE id=? AND revision=? AND org=? AND active=1').run(action.bindingId,action.revision,this.org);
   require(r.changes===1,'Vínculo ou revisão não está ativo.');
   this.db.prepare('INSERT INTO audit(kind,binding_id,at) VALUES(?,?,?)').run('binding_revoked',action.bindingId,this.clock());
   return {...nonPosting,revoked:true};
  });
 }
 receive(packet,signature,targetPrivateKey){
  require(exact(packet,'bindingId,draft,revision,schema')&&packet.schema==='anna.commercial.lab-transfer.v1'&&uuid(packet.bindingId)&&integer(packet.revision)&&Buffer.byteLength(canonical(packet))<=32768,'Transferência inválida.');
  return transaction(this.db,()=>{
   const row=this.db.prepare('SELECT * FROM bindings WHERE id=? AND active=1 AND revision=? AND org=?').get(packet.bindingId,packet.revision,this.org);
   require(row&&this.clock()<row.expires,'Vínculo revogado, obsoleto ou expirado.');
   const c=JSON.parse(row.contract),{source,target}=this.catalog(c);
   require(signed(packet,signature,source.key),'Assinatura de origem inválida.');
   const d=packet.draft;
   require(d?.source===c.source,'Módulo de origem incompatível.');
   const view=inspectDraft(d,{organizationId:c.organizationId,unitId:c.sourceUnitId});
   const record=recordId(d),hash=digest(d);
   const previous=this.db.prepare('SELECT * FROM inbox WHERE source=? AND org=? AND unit=? AND record_id=?').get(d.source,this.org,c.sourceUnitId,record);
   if(previous){
    require(previous.source_key===d.idempotencyKey&&previous.payload_hash===hash&&previous.binding_id===c.id,'Conferência anterior existe: revisão, conteúdo ou destino divergente.');
    return JSON.parse(previous.receipt);
   }
   const receipt={schema:'anna.commercial.lab-receipt.v1',bindingId:c.id,revision:c.revision,organizationId:this.org,source:d.source,sourceUnitId:c.sourceUnitId,targetUnitId:c.targetUnitId,installationId:c.installationId,sourceKey:d.idempotencyKey,payloadHash:hash,itemCount:view.itemCount,totalCents:view.totalCents,...nonPosting};
   const targetSeal=seal(receipt,targetPrivateKey);
   require(signed(receipt,targetSeal,target.key),'Chave do PDV não corresponde ao destino aprovado.');
   const result={receipt,signature:targetSeal};
   this.db.prepare('INSERT INTO inbox VALUES(?,?,?,?,?,?,?,?)').run(d.source,this.org,c.sourceUnitId,record,d.idempotencyKey,c.id,hash,canonical(result));
   this.db.prepare('INSERT INTO audit(kind,binding_id,at) VALUES(?,?,?)').run('draft_received',c.id,this.clock());
   return result;
  });
 }
}
// The originating module independently confirms the target receipt, then stores a non-financial acknowledgement.
export function acknowledge(path,{packet,contract,targetKey,result}){
 const d=packet.draft,r=result?.receipt;
 require(contract.targetKeyHash===fingerprint(targetKey),'Chave de destino não corresponde ao vínculo.');
 require(exact(result,'receipt,signature')&&signed(r,result.signature,targetKey)&&r.schema==='anna.commercial.lab-receipt.v1'&&r.bindingId===contract.id&&packet.bindingId===contract.id&&r.revision===contract.revision&&packet.revision===contract.revision&&r.organizationId===contract.organizationId&&r.source===contract.source&&r.sourceUnitId===contract.sourceUnitId&&r.targetUnitId===contract.targetUnitId&&r.installationId===contract.installationId&&r.sourceKey===d.idempotencyKey&&r.payloadHash===digest(d)&&r.status==='preview_only'&&r.canPost===false&&r.paymentStatus==='not_registered'&&r.fiscalStatus==='not_issued'&&r.totalCents===d.totalCents&&r.itemCount===d.items.length,'Confirmação do destino incompatível.');
 const db=new DatabaseSync(path);
 try{
  db.exec('CREATE TABLE IF NOT EXISTS acknowledgements(source_key TEXT PRIMARY KEY,receipt TEXT NOT NULL)');
  return transaction(db,()=>{const prior=db.prepare('SELECT receipt FROM acknowledgements WHERE source_key=?').get(r.sourceKey);
   if(prior){require(prior.receipt===canonical(result),'Confirmação divergente.');return {duplicate:true,...nonPosting}}
   db.prepare('INSERT INTO acknowledgements VALUES(?,?)').run(r.sourceKey,canonical(result));return {duplicate:false,...nonPosting};
  });
 }finally{db.close()}
}
