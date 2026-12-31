import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base='http://127.0.0.1:8080',browser=await chromium.launch({headless:true,...(process.env.ANNA_CHROMIUM_PATH?{executablePath:process.env.ANNA_CHROMIUM_PATH}:{}),args:['--no-sandbox']});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 for(const width of [390,768,1024,1363,1600]){
  let mode='mixed',hold=false,failSd=false,analytics=false,requestCount=0;
  const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://**/*',async route=>{
   const u=new URL(route.request().url()),headers={'access-control-allow-origin':base,'access-control-allow-headers':'authorization,content-type','access-control-allow-credentials':'true','access-control-allow-methods':'GET,POST,OPTIONS'};
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
   if(u.hostname==='esm.sh')return route.fulfill({status:200,headers,contentType:'application/javascript',body:'export function createAuthClient(){return {getSession:async()=>sessionStorage.getItem("fixture-logout")==="1"?{data:null}:{data:{user:{id:"fixture",email:"test@example.invalid"},session:{access_token:"x.eyJzdWIiOiJmaXh0dXJlIiwiZXhwIjo0MTAyNDQ0ODAwfQ.x"}}},signOut:async()=>{sessionStorage.setItem("fixture-logout","1");return {data:true}}}}'});
   let d;
   if(u.pathname.endsWith('/admin/authorize')){requestCount++;if(hold)await sleep(400);d={authenticated:true,admin_authorized:mode==='master'};}
   else if(u.pathname.endsWith('/institution/me')){if(hold)await sleep(400);d=mode==='malformed'?{authorized:true,modules:[{code:'inventario'}]}:{authorized:mode!=='revoked',modules:[{code:'inventario',name:'Inventário'},{code:'service-desk',name:'Service Desk'},'AnnA Analytics'],institutions:[{id:'a',name:'Escola A',role:'teacher'},...(mode==='mixed'?[{id:'b',name:'Escola B',role:'institution_admin'}]:[])]};}
   else if(u.pathname.endsWith('/auth/access')){if(failSd)return route.fulfill({status:503,headers,body:'{}'});d={authorized:mode==='teacher'};}
   else if(u.pathname.endsWith('/portal/context'))d={authenticated:true,master:false,institutions:analytics?[{id:'a',role:'consultation',permissions:{report:true}}]:[]};
   else if(u.searchParams.get('mode')==='governance_context')d={authorized:mode==='mixed',institutions:[{id:'b'}]};
   else return route.abort();
   return route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify(d)});
  });
  await page.goto(base+'/app/');const retry=page.locator('#hub-access-retry');await retry.waitFor({state:'visible'});
  const commercialNames=['AnnA Beauty Pro','AnnA Commerce','AnnA Food','AnnA Auto'];
  const commercialVisible=async()=>Promise.all(commercialNames.map(n=>page.locator('[data-module="'+n+'"]').isVisible()));
  const visible=code=>page.locator('[data-module-code="'+code+'"]').isVisible();
  assert.equal(await visible('inventario'),true);assert.equal(await visible('service-desk'),false);assert.equal(await visible('anna-analytics'),false);assert.equal(await visible('anna-meet'),false);
  assert.deepEqual(await commercialVisible(),[false,false,false,false]);
  assert.match(await page.locator('#anna-account-role').innerText(),/2 instituições vinculadas.*Administração em 1/);
  const orgVisible=()=>page.locator('#organization-users-nav').evaluate(e=>getComputedStyle(e).display!=='none');
  assert.equal(await orgVisible(),true);
  assert.equal(await page.locator('#connect-governance-nav').evaluate(e=>getComputedStyle(e).display!=='none'),true);
  assert.equal(await page.locator('[data-module="AnnA Analytics"]').count(),1);
  let overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert.equal(overflow,false,'no horizontal scroll '+width);
  // Revalidation blanks stale cards and admin navigation before response.
  mode='teacher';hold=true;analytics=true;await retry.click();await page.waitForFunction(()=>document.documentElement.dataset.modulesAuthorized==='false');assert.equal(await visible('inventario'),false);assert.equal(await orgVisible(),false);
  await retry.waitFor({state:'visible'});assert.equal(await visible('inventario'),true);assert.equal(await visible('service-desk'),true);assert.equal(await visible('anna-analytics'),true);assert.equal(await orgVisible(),false);assert.equal(await page.locator('#connect-governance-nav').evaluate(e=>getComputedStyle(e).display!=='none'),false);
  // Failure of dedicated services cannot leave cards visible from the previous result.
  mode='malformed';hold=false;failSd=true;analytics=false;await retry.click();await retry.waitFor({state:'visible'});assert.equal(await visible('inventario'),false);assert.equal(await visible('service-desk'),false);assert.equal(await visible('anna-analytics'),false);assert.match(await page.locator('#anna-account-role').innerText(),/indisponível/);
  // Master gets complete catalog, exactly one Analytics card, including master-only components.
  mode='master';await retry.click();await retry.waitFor({state:'visible'});assert.equal(await visible('anna-analytics'),true);assert.equal(await visible('anna-meet'),true);assert.equal(await page.locator('[data-module="AnnA Business"]').isVisible(),true);assert.equal(await orgVisible(),true);
  assert.deepEqual(await commercialVisible(),[true,true,true,true]);
  await page.locator('#hub-area').selectOption('negocios-comercio');
  assert.equal(await page.locator('.dash-tile:not([hidden])').count(),4);
  await page.locator('#module-search').fill('Commerce');
  assert.deepEqual(await commercialVisible(),[false,true,false,false]);
  await page.locator('#module-search').fill('');
  await page.locator('#hub-area').selectOption('');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  // Browser restoration revalidates and revokes Master display without any write.
  mode='revoked';await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));await retry.waitFor({state:'visible'});
  assert.equal(await page.locator('[data-module="AnnA Business"]').isVisible(),false);assert.equal(await visible('inventario'),false);assert.equal(await orgVisible(),false);assert.equal(await page.locator('#master-nav').evaluate(e=>getComputedStyle(e).display!=='none'),false);
  assert.deepEqual(await commercialVisible(),[false,false,false,false]);
  assert.ok(requestCount>=5);assert.deepEqual(errors,[]);
  // A confirmed logout invalidates the UI immediately and returns to the central login.
  if(width===1363){
   mode='master';await retry.click();await retry.waitFor({state:'visible'});
   await page.locator('#anna-signout').click();await page.waitForURL('**/app/login-neon.html?signed_out=1',{timeout:10000});
  }
  console.log('Hub etapa 1, largura '+width+': escopo misto, autorização dedicada, revogação, Master, BFCache e layout OK.');
  await page.close();
 }
}finally{await browser.close();}
