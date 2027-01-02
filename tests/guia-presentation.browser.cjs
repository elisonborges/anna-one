const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.GUIA_CHROMIUM||undefined,args:['--no-sandbox']});
 try{for(const [width,height] of [[320,640],[360,740],[390,844],[768,1024],[1280,800],[1440,900]]){
  const ctx=await browser.newContext({viewport:{width,height}}),page=await ctx.newPage(),errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!=='https://portal.test'){external.push(url.href);return route.abort();}
   const file=path.join(process.cwd(),url.pathname.slice(1));
   if(!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:''});
   return route.fulfill({path:file,contentType:({'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
  });
  await page.goto('https://portal.test/app/modulo-preview.html?modulo=guia#recursos');
  await page.waitForURL('https://portal.test/app/guia-apresentacao.html#recursos');await page.locator('#guia-title').waitFor();
  // Legacy preview already includes the AnnA widget. Check the new page itself separately.
  assert.ok(external.every(u=>u==='https://annaone.com.br/assets/anna-virtual-widget.js?v=1'));external.length=0;
  await page.reload();await page.locator('#guia-title').waitFor();
  assert.equal(await page.title(),'AnnA Guia | AnnA One');
  assert.equal(await page.locator('.guia-feature').count(),6);assert.equal(await page.locator('.guia-steps article').count(),3);
  assert.equal(await page.locator('.guia-hero a.guia-primary').getAttribute('href'),'https://guia.annaone.com.br/#directory');
  assert.equal(await page.locator('.guia-hero a.guia-secondary').getAttribute('href'),'https://guia.annaone.com.br/#advertise');
  assert.equal(await page.locator('.guia-status-grid .planned').innerText(),'Em homologação');
  assert.match(await page.locator('.guia-governance').innerText(),/não representam vagas em tempo real/);
  assert.match(await page.locator('figcaption').innerText(),/Nenhum anúncio real/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.locator('img').evaluateAll(images=>images.every(i=>i.complete&&i.naturalWidth>0)),true);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  if(width<=1000){const menu=page.locator('.anna-menu');await menu.click();assert.equal(await menu.getAttribute('aria-expanded'),'true');assert.equal(await page.locator('#anna-nav').isVisible(),true);await menu.click();}
  await page.evaluate(()=>window.scrollTo(0,0));
  if(process.env.SCREENSHOTS)await page.screenshot({path:path.join(process.env.SCREENSHOTS,'guia-'+width+'.png'),fullPage:true});
  console.log(width+'x'+height+': redirect/anchor, CTA URLs, assets, disclosure, menu, no horizontal overflow or external requests');
  await ctx.close();
 }}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
