import {chromium} from 'playwright';import assert from 'node:assert/strict';
import {CONTRACTS,PILOT} from '../app/master-governance.mjs';
const base='http://127.0.0.1:8080',browser=await chromium.launch({headless:true});
const A=PILOT,B='00000000-0000-4000-8000-000000000002',M='00000000-0000-4000-8000-000000000003';
const orgs=[{id:A,name:'AnnA One fictícia',status:'active',organization_kind:'independent'},{id:B,name:'Filial fictícia',status:'active',organization_kind:'independent'}],org=id=>orgs.find(x=>x.id===id);
const actors={master:{id:'00000000-0000-4000-8000-000000000011',email:'master@example.invalid',name:'Master fictício',emailVerified:true},admin:{id:'00000000-0000-4000-8000-000000000012',email:'admin@example.invalid',name:'Admin fictício',emailVerified:true},teacher:{id:'00000000-0000-4000-8000-000000000013',email:'teacher@example.invalid',name:'Docente fictício',emailVerified:true}};
const token=a=>'x.'+Buffer.from(JSON.stringify({sub:a.id,exp:Date.now()/1000+3600})).toString('base64url')+'.x';
const sdk='export function createAuthClient(){const request=async(p,b)=>{const r=await fetch("https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth"+p,{method:b?"POST":"GET",headers:b?{"content-type":"application/json"}:{},credentials:"include",body:b?JSON.stringify(b):undefined});const d=await r.json();return r.ok?d:{error:d}};return {getSession:()=>request("/get-session"),signIn:{email:b=>request("/sign-in/email",b)},signOut:()=>request("/sign-out",{})}}';
async function fixture(width){
 let actor=null,masterGranted=true;
 const manual={[A]:false,[B]:false},individual={[A]:false,[B]:false},writes=[],calls=[],events=[],errors=[];
 const page=await browser.newPage({viewport:{width,height:900},acceptDownloads:true});page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 const isMaster=()=>actor===actors.master&&masterGranted;
 const canManage=id=>isMaster()||actor===actors.admin&&id===A;
 function module(id){return {id:M,code:'labpc',name:'LabPC',status:'available',enabled:manual[id],commercial_enabled:false,effective_enabled:manual[id],parent_allowed:true}}
 const context=()=>actor?{data:{user:actor,session:{user:actor,access_token:token(actor)}}}:{data:null};
 await page.route('https://**/*',async r=>{
 const u=new URL(r.request().url()),method=r.request().method(),headers={'access-control-allow-origin':base,'access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,POST,PUT,PATCH,DELETE,OPTIONS','access-control-allow-credentials':'true'};
 if(method==='OPTIONS')return r.fulfill({status:204,headers});if(u.hostname==='esm.sh')return r.fulfill({status:200,headers,contentType:'application/javascript',body:sdk});
 let d={items:[]},status=200;const p=u.pathname,body=()=>r.request().postDataJSON();
 if(u.hostname.includes('neonauth')){
  if(p.endsWith('/get-session'))d=context();
  else if(p.endsWith('/token')){if(actor)d={token:token(actor)};else{status=401;d={error:'no_session'}}}
  else if(p.endsWith('/sign-in/email')){actor=Object.values(actors).find(a=>a.email===body().email)||null;d=context();}
  else if(p.endsWith('/sign-out')){actor=null;d={data:true};}
  else return r.abort();
  return r.fulfill({status,headers,contentType:'application/json; charset=utf-8',body:JSON.stringify(d)});
 }
 if(!u.hostname.includes('workers.dev')&&!u.hostname.includes('supabase.co'))return r.abort();
 calls.push({path:p,method,query:u.search,actor:actor?.email||null});
 const id=u.searchParams.get('institution_id');
 if(p==='/health/db')d={database:'connected'};
 else if(!actor||r.request().headers().authorization!=='Bearer '+token(actor)){
  // Reconstruct the token subject, not time-varying fixture expiry, for the simulated server.
  let sub;try{sub=JSON.parse(Buffer.from((r.request().headers().authorization||'').split('.')[1],'base64url')).sub}catch{}
  if(!actor||sub!==actor.id){status=401;d={error:'unauthorized'};return r.fulfill({status,headers,contentType:'application/json; charset=utf-8',body:JSON.stringify(d)})}
 }
 if(p==='/v1/admin/authorize')d={authenticated:!!actor,admin_authorized:isMaster()};
 else if(p==='/v1/institution/me')d={authorized:true,institutions:actor===actors.teacher?[{id:A,name:org(A).name,role:'teacher'},{id:B,name:org(B).name,role:'teacher'}]:actor===actors.admin?[{id:A,name:org(A).name,role:'institution_admin'}]:[],modules:actor===actors.teacher&&manual[A]&&individual[A]?[{code:'labpc',name:'LabPC'}]:[]};
 else if(p==='/v1/admin/institutions')d={items:isMaster()?orgs:[]};
 else if(p==='/v1/master-invitation')d={invitation:null};
 else if(p==='/v1/admin/modules')d={items:[module(A)]};
 else if(p.endsWith('/modules')&&p.includes('/admin/institutions/')){
  const target=p.split('/')[4];if(!isMaster()||!org(target)){status=403;d={error:'denied'}}else if(method==='PUT'){const row=body();assert.equal(row.module_id,M);writes.push({action:'manual',id:target,enabled:row.enabled});manual[target]=row.enabled;d={ok:true};}else d={institution:org(target),modules:[module(target)]};
 }else if(p==='/v1/admin/user-modules'){
  if(!id)d={items:isMaster()?orgs:actor===actors.admin?[org(A)]:[]};
  else if(!canManage(id)){status=403;d={error:'denied'}}else{
   assert.equal(u.searchParams.get('email'),actors.teacher.email);
   if(method==='PUT'){const b=body();assert.equal(b.module_id,M);assert.ok(!b.enabled||manual[id]);individual[id]=b.enabled;writes.push({action:'individual',id,enabled:b.enabled});events.push({id:'evt-'+events.length,category:'permissions',action:b.enabled?'grant':'revoke',actor_id:actor.id,actor_name:actor.name,subject_name:actors.teacher.name,item_count:1,created_at:'2026-12-26T15:00:00Z'});d={saved:true};}
   else d={institution_id:id,institution_status:'active',user:{id:actors.teacher.id,email:actors.teacher.email,role:'teacher',active:true},modules:[{...module(id),institution_enabled:manual[id],user_enabled:individual[id],effective:manual[id]&&individual[id]}]};
  }
 }else if(p==='/v1/admin/organization-users'){
  if(!id){if(!isMaster()&&actor!==actors.admin){status=403;d={error:'denied'}}else d={institutions:isMaster()?orgs:[org(A)]};}
  else if(!canManage(id)){status=403;d={error:'denied'}}else if(method==='POST'){const b=body();if(b.action==='preview')d={rows:b.rows.map(v=>({display_name:v.name,email:v.email,requested_role:v.role,result:'new_request'}))};else{writes.push({action:b.action,id});d={created:b.rows.length,skipped:0}}}
  else d={institution:org(id),people:[],pending:[],modules:[]};
 }else if(p==='/v1/admin/organization-audit'){
 if(!canManage(id)){status=403;d={error:'denied'}}else d={institution:org(id),filters:{from:u.searchParams.get('from'),to:u.searchParams.get('to'),category:'all'},generated_at:'2026-12-26T15:00:00Z',total:events.length,page:1,size:100,events:events.slice(),current_summary:{total:1,active:1,enabled_permissions:individual[A]?1:0}};
 }else if(p.endsWith('/commercial-sources'))d={scope:'institution',individual_access:false,limit:200,items:[]};
 else if(u.searchParams.get('mode')==='governance_master')d={institution:org(id),native_activation:false,rows:Object.keys(CONTRACTS).map(contract_code=>({contract_code,allowed:false,request_state:'none',revision:0}))};
 else if(u.searchParams.get('mode')==='governance_context')d={authorized:false,institutions:[]};
 else if(p.endsWith('/portal/context'))d={authenticated:true,master:false,institutions:[]};
 else if(p.endsWith('/auth/access'))d={authorized:false};
 else if(method!=='GET'){status=403;d={error:'fixture unexpected write'};writes.push({action:'unexpected',path:p,method});}
 return r.fulfill({status,headers,contentType:'application/json; charset=utf-8',body:JSON.stringify(d)});
 });
 return {page,manual,individual,writes,calls,events,errors,actor:who=>{actor=who?actors[who]:null},masterGranted:v=>{masterGranted=v}};
}
async function login(f,who){f.actor(null);const p=f.page;await p.goto(base+'/app/login-neon.html');await p.getByText('Informe seu e-mail e senha.',{exact:true}).waitFor();await p.locator('#email').fill(actors[who].email);await p.locator('#password').fill('senha-ficticia-1234');await p.getByRole('button',{name:'Entrar',exact:true}).click();await p.waitForURL('**/app/');await p.locator('#hub-access-retry').waitFor();}
const hubModule=p=>p.locator('[data-module-code="labpc"]');
async function individualPage(f,id){const p=f.page;await p.goto(base+'/app/gestao-acessos-por-login.html');await p.getByText(/Escolha a instituição e informe o login existente/).waitFor();await p.locator('#institution').selectOption(id);await p.locator('#email').fill(actors.teacher.email);await p.getByRole('button',{name:'Consultar módulos do login'}).click();await p.locator('#editor').waitFor();}
async function masterPage(f){const p=f.page;await p.goto(base+'/app/admin-master-preview.html#permissoes');await p.locator('#permissions-institution').waitFor();await p.waitForFunction(()=>document.documentElement.dataset.masterSessionLocked==='false');await p.locator('#permissions-institution').selectOption(A);await p.locator('tr[data-module-code="labpc"]').waitFor();}
try{
 for(const width of [390,1280]){
 const f=await fixture(width),p=f.page;
 await login(f,'master');assert.equal(await p.evaluate(()=>document.documentElement.dataset.masterAuthorized),'true');assert.equal(await p.locator('#master-nav').getAttribute('hidden'),null);await masterPage(f);
 const row=p.locator('tr[data-module-code="labpc"]');await row.getByRole('button',{name:'Conceder manual'}).click();await p.getByText(/Origem manual concedida e conferida/).waitFor();assert.equal(f.manual[A],true);assert.equal(f.manual[B],false);
 await individualPage(f,A);await p.getByRole('button',{name:'Conceder individual'}).click();await p.getByText(/Concessão individual registrada e conferida/).waitFor();assert.equal(f.individual[A],true);
 await individualPage(f,B);assert.equal(await p.getByRole('button',{name:'Conceder individual'}).isDisabled(),true);assert.equal(f.writes.length,2);
 await login(f,'teacher');assert.ok(await hubModule(p).isVisible());assert.equal(await p.evaluate(()=>document.documentElement.dataset.masterAuthorized),'false');
 await p.goto(base+'/app/admin-master-preview.html');await p.getByText('Acesso Master não autorizado pelo servidor.',{exact:true}).waitFor();assert.equal(await p.locator('#app').isVisible(),false);
 await login(f,'admin');assert.equal(await p.evaluate(()=>document.documentElement.dataset.institutionAuthorized),'true');assert.ok(await p.locator('#organization-users-nav').evaluate(e=>getComputedStyle(e).display!=='none'));await p.goto(base+'/app/gestao-usuarios.html?institution_id='+A);await p.getByText(/Organização autorizada/).waitFor();assert.equal(await p.locator('#institution option').count(),1);
 await p.locator('#tabImport').click();await p.locator('#file').setInputFiles({name:'ficticio.csv',mimeType:'text/csv',buffer:Buffer.from('nome;email;perfil\nNovo docente;novo@example.invalid;Professor\n')});await p.locator('#preview').waitFor();await p.locator('#confirm').check();
 f.actor('teacher');await p.locator('#commit').click();await p.locator('#workspace').waitFor({state:'hidden'});assert.equal(f.writes.length,2);
 await login(f,'admin');await p.goto(base+'/app/gestao-usuarios-auditoria.html?institution_id='+A);await p.locator('#report').waitFor();let downloads=0;p.on('download',()=>downloads++);f.actor('teacher');await p.locator('#exportPage').click();await p.locator('#workspace').waitFor({state:'hidden'});assert.equal(downloads,0);
 await login(f,'master');await individualPage(f,A);f.masterGranted(false);await p.getByRole('button',{name:'Revogar individual'}).click();await p.locator('#editor').waitFor({state:'hidden'});assert.equal(f.writes.length,2);
 f.masterGranted(true);await login(f,'master');await individualPage(f,A);await p.getByRole('button',{name:'Revogar individual'}).click();await p.getByText(/Concessão individual revogada e conferida/).waitFor();assert.equal(f.individual[A],false);assert.equal(f.individual[B],false);
 await masterPage(f);f.actor('admin');await row.getByRole('button',{name:'Revogar manual'}).click();await p.waitForFunction(()=>document.documentElement.dataset.masterSessionLocked==='true');await row.waitFor({state:'hidden'});assert.equal(f.manual[A],true);assert.equal(f.writes.length,3);
 await login(f,'teacher');assert.equal(await hubModule(p).isVisible(),false);assert.equal(await p.evaluate(()=>document.documentElement.dataset.masterAuthorized),'false');
 await p.locator('#anna-signout').click();await p.waitForURL('**/app/login-neon.html?signed_out=1');assert.equal(await p.getByRole('button',{name:'Entrar',exact:true}).isVisible(),true);
 assert.deepEqual(f.writes,[{action:'manual',id:A,enabled:true},{action:'individual',id:A,enabled:true},{action:'individual',id:A,enabled:false}]);assert.equal(f.events.length,2);assert.deepEqual(f.errors,[]);
 console.log('Jornada integral '+width+'px: login, Master, concessão central/individual, dois vínculos, negação, auditoria, troca de sessão, revogação e saída; 3 escritas exclusivamente fictícias.');await p.close();
 }
}finally{await browser.close()}
