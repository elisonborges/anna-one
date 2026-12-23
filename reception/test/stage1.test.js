import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {createApp} from '../server.js';
import {createAuthority,AccessError} from '../authority.js';
const load=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const ids=Array.from({length:6},(_,i)=>'10000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
const A='20000000-0000-4000-8000-000000000001',B='20000000-0000-4000-8000-000000000002';
function pool(db){
 let lock=Promise.resolve();
 return {async connect(){let release;const prev=lock;lock=new Promise(r=>release=r);await prev;return {query:(s,p)=>db.query(s,p),release}},query:(s,p)=>db.query(s,p)};
}
test('real Postgres WASM and HTTP: central + tenant isolation + school withdrawal lifecycle',async t=>{
 const db=new PGlite(),central=new PGlite();
 await db.exec(load('./baseline.sql'));
 await db.exec("CREATE ROLE reception_runtime_v2 NOLOGIN NOINHERIT NOBYPASSRLS");
 await db.exec(load('../migrations/001_organization_scope.sql'));
 await central.exec(load('./central-fixture.sql'));
 await central.exec(load('../migrations/002_central_authority.sql'));
 for(let i=0;i<6;i++)await central.query('INSERT INTO neon_auth."user" VALUES($1,$2,$3,true,false)',[ids[i],['Master','Admin A','Apoio','Portaria','Recepção','Admin B'][i],'u'+i+'@test.invalid']);
 await central.query('INSERT INTO public.platform_admins VALUES($1)',[ids[0]]);
 for(const [id,name] of [[A,'Escola A'],[B,'Escola B']])await central.query("INSERT INTO public.institutions VALUES($1,$2,'active',null)",[id,name]);
 for(let i=1;i<6;i++)await central.query('INSERT INTO public.memberships VALUES($1,$2,$3,true)',[i===5?B:A,ids[i],i===1||i===5?'institution_admin':i===2?'manager':i===3?'technician':'teacher']);
 await central.exec("INSERT INTO public.user_module_permissions SELECT institution_id,user_id,(SELECT id FROM public.modules WHERE code='anna-recepcao'),true FROM public.memberships; INSERT INTO business.master_effective_institution_modules SELECT id,(SELECT id FROM public.modules WHERE code='anna-recepcao'),true FROM public.institutions");
 await db.exec('SET ROLE reception_runtime_v2');await central.exec('SET ROLE anna_reception_authority_runtime');
 const auth=createAuthority(pool(central),async token=>{const n=Number(token);if(!ids[n])throw new AccessError(401,'invalid');return ids[n]});
 const app=createApp({pool:pool(db),authority:auth,secret:'x'.repeat(64)});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const root='http://127.0.0.1:'+server.address().port+'/api/';
 let calls=0;
 async function api(path,{who=1,org=A,method='GET',body,status=200,origin='https://annaone.com.br'}={}){
  const headers={Origin:origin,'X-Organization-Id':org};if(who!==null)headers.Authorization='Bearer '+who;if(body)headers['Content-Type']='application/json';
  const r=await fetch(root+path,{method,headers,body:body?JSON.stringify(body):undefined});calls++;const x=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(x));return x;
 }
 try{
 await api('me',{who:null,status:401});
 await api('me',{origin:'https://bad.invalid',status:403});
 assert.equal((await api('context',{who:0})).organizations.length,2);
 assert.equal((await api('context',{who:1})).organizations.length,1);
 await api('me',{who:1,org:B,status:403});
 await api('me',{who:2,status:403});
 await api('usuarios',{method:'POST',body:{email:'u2@test.invalid',perfil:'apoio'},status:201});
 await api('usuarios',{method:'POST',body:{email:'u3@test.invalid',perfil:'portaria'},status:201});
 await api('usuarios',{method:'POST',body:{email:'u4@test.invalid',perfil:'recepcao'},status:201});
 await api('usuarios',{method:'POST',body:{email:'u5@test.invalid',perfil:'apoio'},status:403});
 await api('usuarios',{who:2,status:403});
 assert.equal((await api('me',{who:2})).user.perfil,'apoio');
 const tA=await api('turmas',{method:'POST',body:{identificacao:'1A',ano_letivo:2027,turno:'Manhã'},status:201});
 const tB=await api('turmas',{who:5,org:B,method:'POST',body:{identificacao:'1A',ano_letivo:2027,turno:'Manhã'},status:201});
 await api('alunos-cadastro',{method:'POST',body:{nome:'Aluno indevido',matricula:'001',turma_id:tB.id},status:409});
 const a=await api('alunos-cadastro',{method:'POST',body:{nome:'Aluno A',matricula:'001',turma_id:tA.id},status:201});
 const b=await api('alunos-cadastro',{who:5,org:B,method:'POST',body:{nome:'Aluno B',matricula:'001',turma_id:tB.id},status:201});
 const r=await api('responsaveis-cadastro',{method:'POST',body:{nome:'Responsável A',telefone:''},status:201});
 await api('autorizacoes-cadastro',{method:'POST',body:{aluno_id:b.id,responsavel_id:r.id,referencia_documental:'DOC TESTE',exige_conferencia:false},status:409});
 await api('autorizacoes-cadastro',{method:'POST',body:{aluno_id:a.id,responsavel_id:r.id,referencia_documental:'DOC TESTE',exige_conferencia:false},status:201});
 await api('liberacoes',{who:2,method:'POST',body:{aluno_id:a.id,responsavel_id:r.id,motivo:'Teste',presencial:true},status:409});
 await api('autorizacoes-cadastro',{method:'PATCH',body:{aluno_id:a.id,responsavel_id:r.id,autorizada:true}});
 assert.equal((await api('alunos?q=Aluno',{who:2})).length,1);
 assert.equal((await api('cadastros',{who:5,org:B})).alunos[0].id,b.id);
 const ticket=await api('liberacoes',{who:2,method:'POST',body:{aluno_id:a.id,responsavel_id:r.id,motivo:'Teste autorizado',presencial:true}});
 await api('validar',{who:5,org:B,method:'POST',body:{code:ticket.code},status:404});
 assert.equal((await api('validar',{who:3,method:'POST',body:{code:ticket.code}})).validavel,true);
 await api('confirmar',{who:3,method:'POST',body:{code:ticket.code,conferido:true}});
 await api('confirmar',{who:3,method:'POST',body:{code:ticket.code,conferido:true},status:409});
 assert.equal((await api('historico',{who:4})).length,1);
 assert.equal((await api('historico',{who:5,org:B})).length,0);
 await central.exec('RESET ROLE');await central.query('UPDATE public.user_module_permissions SET enabled=false WHERE user_id=$1',[ids[2]]);await central.exec('SET ROLE anna_reception_authority_runtime');
 await api('me',{who:2,status:403});
 const rs=await db.query('SELECT count(*)::int AS n FROM reception.alunos');assert.equal(rs.rows[0].n,0,'no org context');
 await assert.rejects(central.query('SELECT id FROM neon_auth."user"'),{code:"42501"});
 const privilege=(await db.query("SELECT has_table_privilege(current_user,'reception.credenciais','SELECT') AS raw,has_table_privilege(current_user,'reception.alunos','DELETE') AS del")).rows[0];assert.equal(privilege.raw,false);assert.equal(privilege.del,false);
 console.log('HTTP calls approved',calls);
 }finally{await new Promise(r=>server.close(r));await db.close();await central.close()}
});
