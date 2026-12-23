import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=path=>readFileSync(join(root,path),'utf8');
const frontend=read('public/app.js');
const index=read('public/index.html');
const styles=read('public/styles.css');
const api=read('api/server.js');

test('frontend e API possuem sintaxe JavaScript válida',()=>{
 assert.doesNotThrow(()=>new Function(frontend));
 assert.doesNotThrow(()=>execFileSync(process.execPath,['--check',join(root,'api/server.js')],{stdio:'pipe'}));
});

test('arquivos espelhados permanecem idênticos ao frontend do Worker',()=>{
 for(const name of ['index.html','app.js','styles.css']){
  assert.equal(read(name),read('public/'+name),name);
 }
});

test('o layout aprovado e o acesso exclusivamente pelo Portal permanecem presentes',()=>{
 for(const id of ['auth-gate','auth-portal-link','classroom-retry','classroom-institution','classroom-signout','module-cards']){
  assert.match(index,new RegExp('id="'+id+'"'));
 }
 assert.doesNotMatch(index,/type="password"/);
 assert.doesNotMatch(frontend,/signIn\.email/);
 assert.match(frontend,/login-neon\.html\?next=classroom/);
 assert.match(frontend,/institutionSelect\.addEventListener/);
 assert.match(styles,/#classroom-app \.sidebar \.brand img/);
 assert.match(styles,/#classroom-app\.layout/);
});

test('API exige JWT e permissão institucional antes das operações',()=>{
 assert.match(api,/jwtVerify\(match\[1\],jwks/);
 assert.match(api,/await permission\(client,userId,institutionId,pathname,req.method\)/);
 assert.match(api,/anna_classroom\.can_manage_institution/);
 assert.match(api,/X-Frame-Options/);
 for(const route of ['/v1/access','/v1/classes','/v1/students','/v1/enrollments','/v1/lessons','/v1/assignments','/v1/submissions','/v1/overview']){
  assert.ok(api.includes(route),route);
 }
});

test('busca nas listas ignora acentos e letras maiúsculas',()=>{
 const match=frontend.match(/ const normalized=text=>(.*?);\n const entries=/s);
 assert.ok(match,'normalizador deve existir na listagem');
 const normalized=new Function('return (text)=>'+match[1])();
 assert.equal(normalized('João Ávila'),normalized('JOAO AVILA'));
});

test('exportação CSV impede fórmulas e escapa aspas',()=>{
 const begin=frontend.indexOf(' const csvCell=value=>{');
 const end=frontend.indexOf(' csv.addEventListener(',begin);
 assert.ok(begin>=0&&end>begin,'proteção CSV deve existir');
 const csvCell=new Function(frontend.slice(begin,end)+' return csvCell;')();
 assert.equal(csvCell('=1+1'),'"\'=1+1"');
 assert.equal(csvCell('+SUM(1)'),'"\'+SUM(1)"');
 assert.equal(csvCell('Nome "Teste"'),'"Nome ""Teste"""');
});

test('integrações usam autenticação do servidor e não expõem gabarito na listagem',()=>{
 assert.match(api,/normalizeEduPlayQuiz/);
 assert.match(api,/can_link_source/);
 assert.match(api,/can_author_eduplay/);
 assert.match(api,/\/v1\/eduplay\/share/);
 assert.match(api,/\/v1\/resources\/share/);
 assert.match(api,/eduplay_quiz/);
 assert.match(api,/\(a\.eduplay_quiz IS NOT NULL\) AS from_eduplay/);
 assert.doesNotMatch(api,/SELECT \* FROM anna_classroom\.assignments/i);
 assert.match(frontend,/anna-eduplay-share/);
 assert.match(frontend,/event\.source!==window\.opener/);
 assert.match(frontend,/pendingEduplayQuiz/);
});

test('origem do Portal e conexão legada verificam origem, janela e nonce',()=>{
 assert.match(api,/allowedOrigins=new Set.*https:\/\/annaone\.com\.br/);
 assert.match(frontend,/event\.origin!=="https:\/\/annaone\.com\.br"/);
 assert.match(frontend,/event\.source!==bridgeWindow/);
 assert.match(frontend,/event\.data\?\.nonce!==bridgeNonce/);
 assert.match(frontend,/legacyWorker&&!shareNonce\)location\.replace\("https:\/\/annaone\.com\.br\/modules\/anna-classroom\/public\//);
 const bridge=read('../../app/classroom-sessao.html');
 assert.match(bridge,/openerWindow\.postMessage\(\{type:"anna-classroom-session",nonce,token:jwt\},"https:\/\/anna-classroom\.elisonborg\.workers\.dev"\)/);
 assert.doesNotMatch(bridge,/localStorage|sessionStorage/);
 assert.match(read('../../app/classroom-acesso.html'),/https:\/\/annaone\.com\.br\/modules\/anna-classroom\/public\//);
});

test('estudante usa exclusivamente atividade própria e publicação controlada',()=>{
 assert.match(api,/current_student\(\$1::uuid,\$2::uuid\)/);
 assert.match(api,/studentRoute\?access\?\.student!==true/);
 assert.match(api,/submit_student_activity\(\$1,\$2,\$3,\$4,\$5::integer\[\]\)/);
 assert.match(frontend,/institution\.student===true/);
 assert.match(frontend,/disponibilizada/);
 const sql=read('database/005_student_access.sql');
 assert.match(sql,/student_visible boolean NOT NULL DEFAULT false/);
 assert.match(sql,/jsonb_build_object\('prompt',q\.value->>'prompt','type',q\.value->>'type','options',q\.value->'options'\)/);
 assert.match(sql,/ON CONFLICT\(assignment_id,student_id\) DO NOTHING/);
 assert.match(sql,/REVOKE INSERT,UPDATE,DELETE ON TABLE anna_classroom\.assignments,anna_classroom\.submissions/);
});

test('avaliação possui versão, liberação institucional e recibo privado',()=>{
 assert.match(api,/expected_version/);
 assert.match(api,/data\.action!=='submit'&&access\.admin!==true/);
 assert.match(api,/student_receipts\(\$1,\$2\)/);
 const sql=read('database/006_evaluation.sql');
 assert.match(sql,/prior\.version<>p_expected/);
 assert.match(sql,/p_action='release' AND prior\.state='pending_release'/);
 assert.match(sql,/UPDATE anna_classroom\.submissions SET grade=prior\.grade,feedback=prior\.feedback/);
 assert.match(sql,/WHERE s\.institution_id=p_institution AND s\.student_id=anna_classroom\.current_student/);
 assert.match(sql,/GRANT SELECT ON TABLE anna_classroom\.evaluation_rubrics,anna_classroom\.rubric_history,anna_classroom\.evaluation_reviews,anna_classroom\.evaluation_history TO classroom_api_service/);
});

test('páginas públicas refletem o Classroom publicado e mantêm a entrada central',()=>{
 const page=read('../../app/classroom-apresentacao.html'),gateway=read('../../app/classroom-acesso.html');
 assert.match(gateway,/IDENTIDADE CENTRAL · ANNA CLASSROOM/);
 assert.doesNotMatch(gateway,/IDENTIDADE CENTRAL · ANNA AGENDA/);
 assert.match(page,/AnnA Classroom · v0\.3\.6/);
 assert.match(page,/Biblioteca digital/);
 assert.match(page,/Ambiente do estudante/);
 assert.match(page,/Avisos nas telas/);
 assert.doesNotMatch(page,/RECURSO PLANEJADO|avaliação completa e comunicação pendentes/);
 assert.match(page,/https:\/\/annaone\.com\.br\/app\/classroom-acesso\.html/);
 assert.match(read('../../app/modulo-preview.html'),/requestedKey==="classroom"\)\{location\.replace\("classroom-apresentacao.html"\)/);
 assert.match(read('../../app/login-neon.html'),/params\.get\('next'\)==='classroom'\?'\.\/classroom-acesso\.html'/);
});
