// Offline-only recovery laboratory. Never accepts a DATABASE_URL or replaces an existing base.
// Recovery substitutes synthetic actors and unusable invitation hashes. All restored kitchens remain inactive.
import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs/promises';
import {randomUUID,randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {openArchive,validateArchive,summarizeArchive} from '../../../shared/food-archive.mjs';
import {foodBackup} from '../src/backup.mjs';
const recoveryActor='00000000-0000-4000-8000-000000000071';
const jsonKeys=new Set(['document','command','quote','amounts','projection','result']);
const migrations=['001_catalog','002_pilot_orders','003_guest_pilot','004_comandas','005_team_checkout','006_production','007_payment_pilot','008_ifood_lab','009_table_qr','010_ingredients','011_delivery'];
// The only dynamic table/column identifiers come from this fixed allow-list.
const specs=[
 ['units','units',['id','slug','active','public_enabled','current_revision','created_at','updated_at'],r=>({created_by:recoveryActor})],
 ['menus','menu_revisions',['revision','document','created_at'],r=>({changed_by:recoveryActor})],
 ['comandas','pilot_comandas',['id','table_number','opened_at','closed_at'],r=>({opened_by:recoveryActor,closed_by:r.closed_at?recoveryActor:null})],
 ['orders','pilot_orders',['id','code','menu_revision','service_day','command','quote','status','version','created_at','comanda_id'],r=>({created_by:recoveryActor})],
 ['events','pilot_order_events',['order_id','version','status','created_at'],r=>({changed_by:recoveryActor})],
 ['splits','pilot_account_splits',['comanda_id','revision','mode','total_cents','amounts','created_at'],r=>({request_id:randomUUID(),created_by:recoveryActor})],
 ['recipes','pilot_recipe_revisions',['revision','menu_revision','document','created_at'],r=>({created_by:recoveryActor})],
 ['plans','pilot_production_plans',['id','recipe_revision','command','projection','created_at','produced_qty','discarded_qty','completed_at'],r=>({created_by:recoveryActor,completed_by:r.completed_at?recoveryActor:null})],
 ['payments','pilot_payment_events',['id','order_id','comanda_id','kind','method','amount_cents','reverses_id','created_at'],r=>({created_by:recoveryActor})],
 ['ifood_runs','pilot_ifood_lab_runs',['id','scenario','result','created_at'],r=>({created_by:recoveryActor})],
 ['ifood_events','pilot_ifood_lab_events',['id','run_id','order_id','merchant_id','code','full_code','provider_at','payload_hash','received_at'],r=>({})],
 ['table_requests','pilot_table_requests',['id','comanda_id','mode','created_at','expires_at','command','quote','submitted_at','rejected_at'],r=>({token_hash:randomBytes(32).toString('hex'),created_by:recoveryActor,rejected_by:r.rejected_at?recoveryActor:null})],
 ['ingredient_movements','pilot_ingredient_movements',['id','ingredient_id','measurement','recipe_revision','kind','delta','counted_qty','plan_id','minimum_qty','created_at'],r=>({created_by:recoveryActor})],
 ['delivery_assignments','pilot_delivery_assignments',['order_id','revision','runner','created_at'],r=>({request_id:randomUUID(),created_by:recoveryActor})]
];
const canonical=x=>{if(Array.isArray(x))return x.map(canonical);if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));if(typeof x==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(x)){// Normalize timezone formatting without losing the original microseconds: default Postgres JSON is UTC.
 return x.replace(/Z$/,'+00:00').replace(/\.0+(?=\+00:00$)/,'');
 }return x;};
function compareRecords(original,restored){
 for(const [name,rows] of Object.entries(original)){const map=a=>a.map(x=>JSON.stringify(canonical(x))).sort();if(JSON.stringify(map(rows))!==JSON.stringify(map(restored[name]||[])))throw Error('Divergência de recuperação no grupo '+name+'.');}
 for(const [name,rows] of Object.entries(restored))if(!Object.hasOwn(original,name)&&rows.length)throw Error('Grupo inesperado na base de recuperação.');
}
export async function restoreIsolated(snapshot,dataDir=null){
 validateArchive(snapshot);
 if(dataDir!==null){if(typeof dataDir!=='string'||!path.isAbsolute(dataDir))throw Error('Informe um novo diretório local absoluto.');await fs.mkdir(dataDir,{recursive:false,mode:0o700});}
 // The dataDir is guaranteed newly created here. No connection to a network service.
 const db=await PGlite.create(dataDir??undefined);
 try{
 for(const file of migrations)await db.exec(await fs.readFile(new URL('../db/migrations/'+file+'.sql',import.meta.url),'utf8'));
 await db.transaction(async tx=>{
  await tx.query("SELECT set_config('anna_food.organization_id',$1,true)",[snapshot.organizationId]);
  for(const [name,table,columns,extras] of specs){
   let rows=snapshot.records[name]??[];if(name==='payments')rows=rows.slice().sort((a,b)=>Number(a.kind==='reversal')-Number(b.kind==='reversal'));
   for(const r of rows){const supplied={organization_id:snapshot.organizationId,...(name==='units'?{}:{unit_id:snapshot.unitId}),...Object.fromEntries(columns.map(k=>[k,r[k]??null])),...extras(r)};if(name==='units'){supplied.active=false;supplied.public_enabled=false;}const cols=Object.keys(supplied),values=cols.map(k=>jsonKeys.has(k)&&supplied[k]!==null?JSON.stringify(supplied[k]):supplied[k]);await tx.query('INSERT INTO anna_food.'+table+'('+cols.join(',')+') VALUES('+cols.map((_,i)=>'$'+(i+1)).join(',')+')',values);}
  }
 });
 const sql=(strings,...values)=>({text:strings.reduce((s,x,i)=>s+(i?'$'+i:'')+x,''),values});
 sql.transaction=queries=>db.transaction(async tx=>{const rows=[];for(const q of queries)rows.push((await tx.query(q.text,q.values)).rows);return rows;});
 const restored=await foodBackup(sql,{role:'master',organizationId:snapshot.organizationId,subject:recoveryActor},snapshot.unitId);
 compareRecords(snapshot.records,restored.records);
 const security=(await db.query("SELECT (SELECT count(*) FROM anna_food.units WHERE active OR public_enabled)::int active,(SELECT count(*) FROM anna_food.pilot_guest_links)::int guests,(SELECT count(*) FROM anna_food.pilot_team_grants)::int grants")).rows[0];if(security.active||security.guests||security.grants)throw Error('Recuperação não isolada.');
 return {status:'verified',counts:summarizeArchive(restored),activeUnits:0,guestLinks:0,teamGrants:0,originalUnchanged:true,mode:'offline_recovery_only'};
 }finally{await db.close();}
}
async function readKey(){
 if(!process.stdin.isTTY)throw Error('Use um terminal interativo; a chave não deve ser passada por argumentos.');
 process.stderr.write('Digite uma chave de recuperação (oculta): ');return new Promise((resolve,reject)=>{let value='';process.stdin.setRawMode(true);process.stdin.resume();process.stdin.setEncoding('utf8');const cleanup=()=>{process.stdin.setRawMode(false);process.stdin.pause();process.stdin.off('data',onData);process.stderr.write('\n')};const onData=s=>{for(const ch of s){if(ch==='\u0003'){cleanup();reject(Error('Cancelado.'));return;}if(ch==='\r'||ch==='\n'){cleanup();resolve(value.trim());return;}if(ch==='\u007f'||ch==='\b')value=value.slice(0,-1);else if(value.length<128)value+=ch}};process.stdin.on('data',onData);});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{if(process.argv.length!==4)throw Error('Uso: node tools/recover.mjs ARQUIVO.anna-backup.json NOVO_DIRETORIO');const file=path.resolve(process.argv[2]),dest=path.resolve(process.argv[3]),stat=await fs.stat(file);if(!stat.isFile()||stat.size>5100000)throw Error('Arquivo inválido ou acima do limite.');const archive=JSON.parse(await fs.readFile(file,'utf8')),key=await readKey(),snapshot=await openArchive(archive,key),proof=await restoreIsolated(snapshot,dest);console.log(JSON.stringify(proof,null,2));}catch(e){console.error(e.message);process.exitCode=1;}
}
