import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8080',browser=await chromium.launch({headless:true}),email='fixture@example.invalid',other='other@example.invalid',inviteId='00000000-0000-4000-8000-000000000001',token='a'.repeat(64);
const SDK='export function createAuthClient(){const req=async(path,body)=>{const r=await fetch("https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth"+path,{method:body?"POST":"GET",headers:body?{"Content-Type":"application/json"}:{},credentials:"include",body:body?JSON.stringify(body):undefined});const d=await r.json();return r.ok?d:{error:{...d,status:r.status}}};return {getSession:()=>req("/get-session"),signIn:{email:b=>req("/sign-in/email",b)},signUp:{email:b=>req("/sign-up/email",b)},signOut:()=>req("/sign-out",{}),requestPasswordReset:b=>req("/request-password-reset",b),resetPassword:b=>req("/reset-password",b)}}';
async function fixture({kind='institution',mode='verified',width=390}={}){
 const page=await browser.newPage({viewport:{width,height:900}}),calls=[],errors=[];let actual=mode==='wrong'?{email:other,emailVerified:true}:mode==='unverified'?{email,emailVerified:false}:mode==='new'?null:{email,emailVerified:true};let accepted=false,changed=false,expired=false,uncertain=false;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://**/*',async route=>{
  const u=new URL(route.request().url()),method=route.request().method(),headers={'access-control-allow-origin':base,'access-control-allow-credentials':'true','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,POST,OPTIONS'};
  if(method==='OPTIONS')return route.fulfill({status:204,headers});
  if(u.hostname==='esm.sh')return route.fulfill({status:200,headers,contentType:'application/javascript',body:SDK});
  const body=method==='POST'?route.request().postDataJSON():null;calls.push({path:u.pathname,method,body});
  let d,status=200;
  if(u.pathname.includes('/institution-admin-invitation/public/')){
   assert.equal(u.pathname.split('/').pop(),inviteId);
   if(expired){status=404;d={error:'expired'};}else d={invitation:{email,display_name:'Pessoa fictícia',institution_name:changed?'Outra organização fictícia':'AnnA fictícia',next_step:accepted?'complete':actual?.email===email&&actual?.emailVerified?'signin':actual?.email===email?'verify':'signin'}};
  }else if(u.pathname.endsWith('/institution-admin-invitation/accept')){assert.equal(method,'POST');assert.equal(u.searchParams.get('convite'),inviteId);if(uncertain){status=503;d={error:'uncertain'};}else{accepted=true;d={ok:true};}}
  else if(u.pathname.endsWith('/institution-admin-invitation'))d={invitation:actual?.email===email&&actual?.emailVerified?{id:inviteId,email,institution_name:changed?'Outra organização fictícia':'AnnA fictícia'}:null};
  else if(u.pathname.endsWith('/master-invitation')){
   if(method==='GET')d={invitation:actual?.email===email&&!accepted?{id:changed?'00000000-0000-4000-8000-000000000002':inviteId,email,expires_at:'2099-01-01T00:00:00Z'}:null};
   else if(uncertain){status=503;d={error:'uncertain'};}else{assert.equal(actual?.email,email);accepted=true;d={ok:true};}
  }else if(u.pathname.endsWith('/organization-invitation')){
   if(body.action==='inspect')d={invitation:{institution_name:'AnnA fictícia',display_name:'Pessoa fictícia',email,requested_role:changed?'manager':'teacher'}};
   else{assert.equal(body.action,'accept');accepted=true;d={ok:true};}
  }else if(u.pathname.endsWith('/get-session'))d=kind==='professional'?(actual?{user:actual}:null):{data:actual?{user:actual}:null};
  else if(u.pathname.endsWith('/token'))d={token:'a.b.c'};
  else if(u.pathname.endsWith('/sign-out')){actual=null;d={data:{success:true}};}
  else if(u.pathname.endsWith('/sign-in/email')){actual={email:body.email,emailVerified:true};d={data:{user:actual}};}
  else if(u.pathname.endsWith('/sign-up/email')){actual={email:body.email,emailVerified:false};d={data:{user:actual}};}
  else if(u.pathname.endsWith('/send-verification-otp'))d={ok:true};
  else if(u.pathname.endsWith('/verify-email')){assert.equal(body.otp,'123456');actual={email:body.email,emailVerified:true};d={ok:true};}
  else if(u.pathname.endsWith('/request-password-reset')){assert.match(body.redirectTo,/\/app\/password-recovery\.html$/);if(mode==='unknown'){status=404;d={code:'USER_NOT_FOUND'};}else d={data:{status:true}};}
  else if(u.pathname.endsWith('/reset-password')){assert.equal(body.token,'recovery-ficticia-123456789');if(mode==='expired'){status=400;d={code:'INVALID_TOKEN'};}else d={data:{status:true}};}
  else return route.abort();
  return route.fulfill({status,headers,contentType:'application/json; charset=utf-8',body:JSON.stringify(d)});
 });
 let path=kind==='institution'?'convite-institucional.html?convite='+inviteId:kind==='master'?'convite-master.html':kind==='professional'?'convite-profissional.html#'+token:kind==='recovery'?'password-recovery.html':kind==='reset'?'password-recovery.html?token=recovery-ficticia-123456789':kind==='badreset'?'password-recovery.html?token=x&token=y':'activate-invitation.html?token='+token;
 await page.goto(base+'/app/'+path);
 return {page,calls,errors,setActual:v=>{actual=v;},change:()=>{changed=true},expire:()=>{expired=true},failAccept:()=>{uncertain=true}};
}
const writes=f=>f.calls.filter(c=>c.method==='POST'&&(c.path.endsWith('/institution-admin-invitation/accept')||c.path.endsWith('/master-invitation')||c.body?.action==='accept'));
try{
 for(const width of [390,768,1024,1363,1600]){
  const f=await fixture({width});const p=f.page;await p.locator('#accept').waitFor();assert.equal(writes(f).length,0);assert.equal(await p.locator('#accept-button').isDisabled(),true);
  await p.locator('#consent-institution').check();await p.locator('#accept-button').click();await p.locator('#complete').waitFor();assert.equal(writes(f).length,1);assert.equal(new URL(p.url()).search,'');assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(f.errors,[]);await p.close();console.log('Aceite institucional explícito, '+width+' px: confirmado sem cadastro duplicado.');
 }
 const wrong=await fixture({mode:'wrong'});await wrong.page.locator('#wrong').waitFor();assert.equal(wrong.calls.filter(c=>c.path.endsWith('/sign-out')).length,0);assert.equal(writes(wrong).length,0);await wrong.page.locator('#switch-institution').click();await wrong.page.locator('#signin').waitFor();assert.equal(wrong.calls.filter(c=>c.path.endsWith('/sign-out')).length,1);await wrong.page.close();
 const unver=await fixture({mode:'unverified'});await unver.page.locator('#verify').waitFor();assert.equal(writes(unver).length,0);await unver.page.locator('#resend-code').click();await unver.page.locator('#verify-code').fill('123456');await unver.page.locator('#confirm-otp').click();await unver.page.locator('#accept').waitFor();assert.equal(writes(unver).length,0);await unver.page.close();
 const ch=await fixture();await ch.page.locator('#accept').waitFor();ch.change();await ch.page.locator('#consent-institution').check();await ch.page.locator('#accept-button').click();await ch.page.getByText(/informações do convite mudaram/).waitFor();assert.equal(writes(ch).length,0);await ch.page.close();
 const un=await fixture();await un.page.locator('#accept').waitFor();un.failAccept();await un.page.locator('#consent-institution').check();await un.page.locator('#accept-button').click();await un.page.getByText(/Aceite não confirmado/).waitFor();await un.page.locator('#consent-institution').check();assert.equal(await un.page.locator('#accept-button').isDisabled(),true);assert.equal(writes(un).length,1);await un.page.close();
 const ma=await fixture({kind:'master'});await ma.page.locator('#accept').waitFor();assert.equal(writes(ma).length,0);await ma.page.locator('#master-consent').check();await ma.page.locator('#accept-button').click();await ma.page.locator('#complete').waitFor();assert.equal(writes(ma).length,1);await ma.page.close();
 const mu=await fixture({kind:'master',mode:'unverified'});await mu.page.locator('#verify').waitFor();assert.equal(mu.calls.filter(c=>c.path.endsWith('/master-invitation')).length,0);await mu.page.locator('#master-send-otp').click();await mu.page.locator('#master-otp').fill('123456');await mu.page.locator('#master-verify-submit').click();await mu.page.locator('#accept').waitFor();assert.equal(writes(mu).length,0);await mu.page.close();
 const mc=await fixture({kind:'master'});await mc.page.locator('#accept').waitFor();mc.change();await mc.page.locator('#master-consent').check();await mc.page.locator('#accept-button').click();await mc.page.getByText(/O convite mudou/).waitFor();assert.equal(writes(mc).length,0);await mc.page.close();
 const pr=await fixture({kind:'professional'});await pr.page.locator('#accept').waitFor();pr.setActual({email:other,emailVerified:true});await pr.page.locator('#consent').check();await pr.page.locator('#acceptButton').click();await pr.page.locator('#wrong').waitFor();assert.equal(writes(pr).length,0);await pr.page.close();
 const messages=[];for(const mode of ['verified','unknown']){
  const f=await fixture({kind:'recovery',mode});await f.page.locator('#submit').waitFor();await f.page.locator('#email').fill(email);await f.page.locator('#submit').click();await f.page.getByText(/Se a conta estiver cadastrada/).waitFor();messages.push(await f.page.locator('#status').innerText());assert.equal(await f.page.locator('#submit').isDisabled(),true);assert.equal(f.calls.filter(c=>c.path.endsWith('/request-password-reset')).length,1);await f.page.close();
 }assert.equal(messages[0],messages[1]);
 for(const mode of ['verified','expired']){
  const f=await fixture({kind:'reset',mode});await f.page.locator('#password-fields').waitFor();await f.page.locator('#password').fill('Ficticia1234');await f.page.locator('#confirm').fill('Ficticia1234');await f.page.locator('#submit').click();await f.page.locator('#form').waitFor({state:'hidden'});await f.page.waitForFunction(()=>!location.search);
  assert.equal(f.calls.filter(c=>c.path.endsWith('/reset-password')).length,1);assert.equal(await f.page.locator('#form').isVisible(),false);assert.match(await f.page.locator('#status').innerText(),mode==='verified'?/Senha definida/:/Não foi possível confirmar/);await f.page.close();
 }
 const bad=await fixture({kind:'badreset'});await bad.page.getByText(/Link de recuperação inválido/).waitFor();assert.equal(bad.calls.length,0);await bad.page.close();
 const old=await fixture({kind:'legacy'});await old.page.getByRole('heading',{name:'Este endereço é de uma ativação anterior'}).waitFor();assert.equal(old.calls.length,0);assert.equal(await old.page.locator('input[type=password]').count(),0);assert.equal(new URL(old.page.url()).search,'');await old.page.close();
 const masterPage=readFileSync('app/admin-master-preview.html','utf8');assert(!masterPage.includes("mastersRequest('/v1/master-invitation','POST')"));assert.equal((masterPage.match(/location.assign\('\.\/convite-master\.html'\)/g)||[]).length,2);
 console.log('Identidade central: divergência de sessão, OTP, convite alterado, resultado incerto sem repetição, Master verificado, recuperação neutra e endereço legado protegidos.');
}finally{await browser.close();}
