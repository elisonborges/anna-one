import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sha256,validateManifest,verifySnapshot,verifyInsertion } from './guard.mjs';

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
