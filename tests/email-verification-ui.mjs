import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const root=resolve(new URL('..',import.meta.url).pathname);
const mime={'.html':'text/html','.mjs':'text/javascript','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{try{const p=new URL(req.url,'http://127.0.0.1').pathname;const f=resolve(root,'.'+p);if(!f.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',mime[extname(f)]||'text/plain');res.end(await readFile(f))}catch{res.statusCode=404;res.end('not found')}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});let count=0;
try{
 for(const [width,height] of [[1366,768],[1024,600],[390,844],[360,640],[320,568]]){
  const page=await browser.newPage({viewport:{width,height}});let sends=0,verifies=0,lastEmail='',lastOtp='',mode='invalid';
  await page.route('https://*.neon.tech/**',async route=>{
   const h={'access-control-allow-origin':origin,'access-control-allow-credentials':'true','access-control-allow-headers':'content-type','access-control-allow-methods':'POST,OPTIONS'};
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:h});
   const d=route.request().postDataJSON(),path=new URL(route.request().url()).pathname;
   if(path.endsWith('send-verification-otp')){sends++;lastEmail=d.email;assert.equal(d.type,'email-verification');return route.fulfill({status:200,headers:h,json:{success:true}})}
   if(path.endsWith('verify-email')){verifies++;lastOtp=d.otp;assert.equal(d.email,lastEmail);
    if(mode==='invalid')return route.fulfill({status:400,headers:h,json:{code:'INVALID_OTP'}});
    if(mode==='false')return route.fulfill({status:200,headers:h,json:{status:false}});
    return route.fulfill({status:200,headers:h,json:{status:true,user:{emailVerified:true}}})}
   return route.abort()
  });
  await page.goto(origin+'/app/verificar-email-neon-experimental.html');
  const layout=()=>page.evaluate(()=>{const m=document.querySelector('main').getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,center:Math.abs(m.x+m.width/2-innerWidth/2)<2,header:!!document.querySelector('header'),footer:!!document.querySelector('footer')}});
  assert.deepEqual(await layout(),{overflow:false,center:true,header:true,footer:true});
  assert.equal(await page.locator('#verify-form').isVisible(),false);await page.locator('#email').fill('OWNER@example.invalid');await page.locator('#send').click();await page.locator('#otp').waitFor({state:'visible'});assert.equal(sends,1);assert.equal(lastEmail,'owner@example.invalid');assert.equal(await page.locator('#resend').isDisabled(),true);
  await page.locator('#otp').fill('111111');await page.locator('#verify').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('inválido'));assert.equal(await page.locator('#success').isVisible(),false);
  mode='false';await page.locator('#otp').fill('222222');await page.locator('#verify').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Não foi possível'));assert.equal(await page.locator('#success').isVisible(),false);
  mode='ok';await page.locator('#otp').fill('333333');await page.locator('#verify').click();await page.locator('#success').waitFor({state:'visible'});assert.equal(lastOtp,'333333');assert.equal(verifies,3);assert.equal(await page.locator('#email').inputValue(),'');assert.equal(await page.locator('#otp').inputValue(),'');
  assert.equal(await page.locator('#success a').getAttribute('href'),'./login-neon.html');assert.equal(await page.getByRole('heading',{name:'E-mail confirmado!'}).isVisible(),true);assert.deepEqual(await layout(),{overflow:false,center:true,header:true,footer:true});
  await page.close();count++;console.log('PASS',width,height)
 }
 console.log(count+' viewports: invalid code, negative response, success, no horizontal overflow, centered card, safe login link');
}finally{await browser.close();server.close()}
