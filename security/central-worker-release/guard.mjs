import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const must = (condition, error) => { if (!condition) throw new Error(error); };
const asBuffer = value => Buffer.isBuffer(value) ? value : Buffer.from(value,'utf8');
const hasAllRoutes = (source, manifest) => manifest.required_route_markers.every(route => source.includes(route)) && (manifest.required_private_rpc_markers||[]).every(marker=>source.includes(marker));

export function validateManifest(manifest) {
  must(manifest?.schema_version===1 && manifest.service==='anna-one-auditoria','Manifesto inválido');
  must(/^[0-9a-f]{8}$/.test(manifest.active_version||''),'Versão ativa inválida');
  must(/^[0-9a-f]{64}$/.test(manifest.sha256||'') && Number.isSafeInteger(manifest.utf8_bytes) && manifest.utf8_bytes>0,'Digest ou tamanho inválido');
  const routes=manifest.required_route_markers;
  must(Array.isArray(routes)&&routes.length>0&&routes.every(r=>typeof r==='string'&&r.startsWith('/'))&&new Set(routes).size===routes.length,'Marcadores de rotas inválidos');
  const rpc=manifest.required_private_rpc_markers;
  must(rpc===undefined||(Array.isArray(rpc)&&rpc.every(x=>typeof x==='string'&&/^async [A-Za-z][A-Za-z0-9_]*\(input\)$/.test(x))&&new Set(rpc).size===rpc.length),'Marcadores RPC inválidos');
  must(manifest.automatic_deploy===false,'Publicação automática permanece bloqueada');
  return true;
}

export function verifySnapshot({manifest, activeVersion, snapshot}) {
  validateManifest(manifest);
  must(activeVersion===manifest.active_version,'Versão ativa divergente; recapture a produção e revise o manifesto');
  const bytes=asBuffer(snapshot);
  must(bytes.length===manifest.utf8_bytes,'Tamanho da versão ativa divergente');
  must(sha256(bytes)===manifest.sha256,'Conteúdo da versão ativa diverge do manifesto');
  const text=bytes.toString('utf8');
  must(Buffer.from(text,'utf8').equals(bytes),'Fonte deve ser UTF-8 sem perda');
  must(hasAllRoutes(text,manifest),'Marcador obrigatório ausente');
  return {valid:true,version:activeVersion,sha256:manifest.sha256,bytes:bytes.length,route_markers:manifest.required_route_markers.length};
}

export function verifyInsertion({manifest,activeVersion,snapshot,candidate,anchor,patch,patchSha256}) {
  verifySnapshot({manifest,activeVersion,snapshot});
  const original=asBuffer(snapshot).toString('utf8');
  const patchBytes=asBuffer(patch);
  const patchText=patchBytes.toString('utf8');
  must(patchBytes.length>0&&Buffer.from(patchText,'utf8').equals(patchBytes),'Patch vazio ou inválido');
  must(/^[0-9a-f]{64}$/.test(patchSha256||'')&&sha256(patchBytes)===patchSha256,'Patch diferente do artefato revisado');
  must(typeof anchor==='string'&&anchor.length>0&&original.split(anchor).length===2,'Âncora ausente ou não exclusiva');
  must(!original.includes(patchText),'Patch já incorporado');
  // Sem substituição arbitrária, sem remoção de bytes antigos e sem deploy.
  const expected=original.replace(anchor,()=>patchText+anchor);
  const next=asBuffer(candidate);
  must(next.equals(Buffer.from(expected,'utf8')),'Candidato altera bytes fora da inserção revisada');
  must(hasAllRoutes(next.toString('utf8'),manifest),'Marcador de rota anterior ausente');
  return {valid:true,sha256:sha256(next),bytes:next.length,inserted_bytes:patchBytes.length,route_markers:manifest.required_route_markers.length,automatic_deploy:false};
}

// Replacement plans are private, reviewed artifacts. This check does not authorize a deploy.
export function verifyReviewedReplacements({manifest,activeVersion,snapshot,candidate,plan,planSha256}) {
 verifySnapshot({manifest,activeVersion,snapshot});
 const bytes=asBuffer(plan);
 must(bytes.length>0&&bytes.length<=65536&&Buffer.from(bytes.toString('utf8'),'utf8').equals(bytes),'Plano privado inválido');
 must(/^[a-f0-9]{64}$/.test(planSha256||'')&&sha256(bytes)===planSha256,'Plano diferente do digest revisado');
 let spec;try{spec=JSON.parse(bytes.toString('utf8'));}catch{throw Error('JSON do plano inválido');}
 const original=asBuffer(snapshot).toString('utf8');
 must(spec?.schema_version===1&&spec.base_version===activeVersion&&spec.base_sha256===manifest.sha256&&/^[a-f0-9]{64}$/.test(spec.candidate_sha256||''),'Plano não identifica a base e candidato');
 must(Array.isArray(spec.replacements)&&spec.replacements.length>=1&&spec.replacements.length<=5,'Plano precisa de uma a cinco substituições pequenas');
 const slices=[];
 for(const row of spec.replacements){
  must(row&&typeof row.label==='string'&&row.label.trim().length>=5&&row.label.length<=120,'Justificativa da substituição ausente');
  must(typeof row.before==='string'&&typeof row.after==='string'&&row.before.length>0&&row.after.length>0&&row.before!==row.after,'Substituição inválida');
  must(Buffer.byteLength(row.before)<=8192&&Buffer.byteLength(row.after)<=8192,'Substituição excede o limite de 8 KiB');
  const start=original.indexOf(row.before);
  must(start>=0&&original.indexOf(row.before,start+1)===-1,'Trecho anterior ausente ou não exclusivo');
  slices.push({start,end:start+row.before.length,after:row.after});
 }
 slices.sort((a,b)=>a.start-b.start);
 for(let i=1;i<slices.length;i++)must(slices[i].start>=slices[i-1].end,'Substituições sobrepostas');
 let expected='',cursor=0;
 for(const row of slices){expected+=original.slice(cursor,row.start)+row.after;cursor=row.end;}
 expected+=original.slice(cursor);
 const next=asBuffer(candidate);
 must(next.equals(Buffer.from(expected,'utf8')),'Candidato modifica bytes fora dos trechos revisados');
 must(sha256(next)===spec.candidate_sha256,'Candidato diferente do digest aprovado');
 const markers=[...manifest.required_route_markers,...(manifest.required_private_rpc_markers||[])];
 must(hasAllRoutes(expected,manifest)&&markers.every(marker=>expected.split(marker).length>=original.split(marker).length),'Marcador obrigatório removido');
 return {valid:true,version:activeVersion,sha256:sha256(next),bytes:next.length,replacements:slices.length,automatic_deploy:false};
}

async function run(argv) {
 const [mode,manifestFile,version,snapshotFile,candidateFile,anchorFile,patchFile,patchSha256]=argv;
 must(['snapshot','insertion','replacement'].includes(mode),'Modo: snapshot, insertion ou replacement');
 must(manifestFile&&version&&snapshotFile,'Uso: node guard.mjs snapshot <manifesto.json> <versao-ativa> <index.js>');
 const manifest=JSON.parse(await readFile(manifestFile,'utf8'));
 const snapshot=await readFile(snapshotFile);
 if(mode==='snapshot')return verifySnapshot({manifest,activeVersion:version,snapshot});
 if(mode==='replacement'){must(candidateFile&&anchorFile&&patchFile,'Uso: node guard.mjs replacement <manifesto.json> <versao-ativa> <base.js> <candidato.js> <plano-privado.json> <sha256-plano>');return verifyReviewedReplacements({manifest,activeVersion:version,snapshot,candidate:await readFile(candidateFile),plan:await readFile(anchorFile),planSha256:patchFile});}
 must(candidateFile&&anchorFile&&patchFile&&patchSha256,'Uso: node guard.mjs insertion <manifesto.json> <versao-ativa> <base.js> <candidato.js> <ancora.txt> <patch.txt> <sha256-patch>');
 return verifyInsertion({manifest,activeVersion:version,snapshot,candidate:await readFile(candidateFile),anchor:await readFile(anchorFile,'utf8'),patch:await readFile(patchFile),patchSha256});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
 try { console.log(JSON.stringify(await run(process.argv.slice(2)))); } catch(e) { console.error('BLOQUEADO:',e.message);process.exitCode=1; }
}
