import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sha256,validateManifest,verifySnapshot,verifyInsertion,verifyReviewedReplacements } from './guard.mjs';

const snapshot=Buffer.from('const routes=["/health","/v1/admin/audit-logs"];\nfunction anchor(){}\n','utf8');
const anchor='function anchor(){}';
const patch=Buffer.from('const add="/v1/audit/institution-report";\n');
const manifest={schema_version:1,service:'anna-one-auditoria',active_version:'0123abcd',sha256:sha256(snapshot),utf8_bytes:snapshot.length,required_route_markers:['/health','/v1/admin/audit-logs'],automatic_deploy:false};
const version=manifest.active_version;
const candidate=Buffer.from(snapshot.toString().replace(anchor,()=>patch.toString()+anchor));
const snapshotArgs={manifest,activeVersion:version,snapshot};
const args={...snapshotArgs,anchor,patch,patchSha256:sha256(patch),candidate};

test('snapshot exato da versão ativa',()=>assert.equal(verifySnapshot(snapshotArgs).valid,true));
test('versão desatualizada bloqueada',()=>assert.throws(()=>verifySnapshot({...snapshotArgs,activeVersion:'aaaaaaaa'}),/Versão ativa divergente/));
test('bytes modificados no mesmo tamanho bloqueados',()=>assert.throws(()=>verifySnapshot({...snapshotArgs,snapshot:Buffer.from(snapshot.toString().replace('/health','/healtX'))}),/Conteúdo/));
test('artefato truncado bloqueado',()=>assert.throws(()=>verifySnapshot({...snapshotArgs,snapshot:snapshot.subarray(0,-1)}),/Tamanho/));
test('rota obrigatória ausente mesmo se hash recalculado bloqueia',()=>{const modified=Buffer.from('const routes=["/health"];');assert.throws(()=>verifySnapshot({...snapshotArgs,snapshot:modified,manifest:{...manifest,sha256:sha256(modified),utf8_bytes:modified.length}}),/Marcador/);});
test('somente inserção de patch revisado passa',()=>assert.deepEqual(verifyInsertion(args),{valid:true,sha256:sha256(candidate),bytes:candidate.length,inserted_bytes:patch.length,route_markers:2,automatic_deploy:false}));
test('alteração ou remoção de trecho anterior bloqueia',()=>assert.throws(()=>verifyInsertion({...args,candidate:Buffer.from(candidate.toString().replace('/health','/removed'))}),/fora da inserção/));
test('patch com hash não aprovado bloqueia',()=>assert.throws(()=>verifyInsertion({...args,patchSha256:'0'.repeat(64)}),/diferente/));
test('âncora ausente ou repetida bloqueia',()=>{for(const a of ['ausente','/'])assert.throws(()=>verifyInsertion({...args,anchor:a}),/Âncora/);});
test('patch duplicado bloqueia',()=>{assert.throws(()=>verifyInsertion({...args,patch:Buffer.from(anchor),patchSha256:sha256(anchor)}),/já incorporado/);});
test('manifesto não pode habilitar publicação automática',()=>assert.throws(()=>validateManifest({...manifest,automatic_deploy:true}),/bloqueada/));
test('manifesto real e 17 marcadores verificados',()=>{const m=JSON.parse(readFileSync(new URL('./baseline.json',import.meta.url)));assert.equal(validateManifest(m),true);assert.equal(m.required_route_markers.length,17);});
test('workflow legado não pode publicar nem receber segredos, mesmo reativado',()=>{const y=readFileSync(new URL('../../.github/workflows/deploy-worker-auditoria.yml',import.meta.url),'utf8');assert.match(y,/workflow_dispatch:/);assert.match(y,/exit 1/);assert.doesNotMatch(y,/\b(?:push|schedule|pull_request|uses|secrets|wrangler|CLOUDFLARE_API_TOKEN)\s*[:.@]/i);assert.doesNotMatch(y,/\b(?:wrangler\s+deploy|git\s+checkout|curl\s+|\bsecrets\.)/i);});

test('marcador RPC privado obrigatório não pode ser perdido',()=>{const m={...manifest,required_private_rpc_markers:['async analyticsInstitutionContextV1(input)']};assert.throws(()=>verifySnapshot({...snapshotArgs,manifest:m}),/Marcador/);const s=Buffer.from(snapshot.toString()+'\nasync analyticsInstitutionContextV1(input){}');assert.equal(verifySnapshot({manifest:{...m,sha256:sha256(s),utf8_bytes:s.length},activeVersion:version,snapshot:s}).valid,true)});

const before='function anchor(){}',after='function anchor(){return true;}';
const revised=Buffer.from(snapshot.toString().replace(before,after));
const spec={schema_version:1,base_version:version,base_sha256:manifest.sha256,candidate_sha256:sha256(revised),replacements:[{label:'Testar validação',before,after}]};
const planArgs=(s=spec,c=revised)=>{const plan=Buffer.from(JSON.stringify(s));return {...snapshotArgs,candidate:c,plan,planSha256:sha256(plan)}};
test('substituição exata revisada preserva demais bytes e não publica',()=>assert.equal(verifyReviewedReplacements(planArgs()).automatic_deploy,false));
test('plano e candidato exigem digest e versão exatos',()=>{assert.throws(()=>verifyReviewedReplacements({...planArgs(),planSha256:'0'.repeat(64)}),/digest/);assert.throws(()=>verifyReviewedReplacements(planArgs({...spec,base_version:'aaaaaaaa'})),/base/);assert.throws(()=>verifyReviewedReplacements(planArgs({...spec,candidate_sha256:'0'.repeat(64)})),/digest/);});
test('substituição não autorizada fora do recorte e marcadores perdidos são bloqueados',()=>{assert.throws(()=>verifyReviewedReplacements(planArgs(spec,Buffer.from(revised.toString().replace('/health','/healtX')))),/fora/);const bad=Buffer.from(snapshot.toString().replace('/health','/healtX'));assert.throws(()=>verifyReviewedReplacements(planArgs({...spec,candidate_sha256:sha256(bad),replacements:[{label:'Trecho inseguro',before:'/health',after:'/healtX'}]},bad)),/Marcador/);});
test('âncoras repetidas, sobreposição, plano amplo e remoção vazia são recusados',()=>{for(const rows of [[{label:'Não exclusivo',before:'/',after:'x'}],[{label:'Trecho total',before,after},{label:'Trecho aninhado',before:'anchor()',after:'changed()'}],[{label:'Remoção vazia',before,after:''}],[{label:'Plano muito extenso',before,after:'x'.repeat(9000)}]])assert.throws(()=>verifyReviewedReplacements(planArgs({...spec,replacements:rows})),/exclusivo|sobrepostas|inválida|limite/);});
