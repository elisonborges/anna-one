const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.GUIA_CHROMIUM||undefined,args:['--no-sandbox']});
 try{for(const source of ['beauty','commerce','food','auto']){
 const ctx=await browser.newContext({viewport:{width:360,height:740},acceptDownloads:true,serviceWorkers:'block'}),page=await ctx.newPage(),errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async r=>{
  const u=new URL(r.request().url());if(u.origin!=='https://anna.test'){external.push(u.origin);return r.abort()}
  if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:`<!doctype html><html lang="pt-BR"><button id="open">Prévia AnnA Guia</button><p id="status"></p><script type="module">import {reviewShowcase} from '/shared/guia-showcase-ui.mjs';let snapshot={source:${JSON.stringify(source)},scope:${JSON.stringify(source==='commerce'?'instance-demo-123':'11111111-1111-4111-8111-111111111111')},unit:'22222222-2222-4222-8222-222222222222',revision:1,name:'Estabelecimento fictício',description:'Atendimento fictício',phone:'86999990000',instagram:'ficticio',privateToken:'secret'};window.changeUnit=()=>snapshot={...snapshot,name:'Outro estabelecimento fictício'};document.querySelector('#open').onclick=()=>reviewShowcase({getSnapshot:async()=>({...snapshot}),report:t=>document.querySelector('#status').textContent=t});</script></html>`});
  const file=path.join(process.cwd(),u.pathname.slice(1));if(!fs.existsSync(file)||!fs.statSync(file).isFile())return r.fulfill({status:404});return r.fulfill({path:file,contentType:'text/javascript'});
 });
 await page.goto('https://anna.test/');await page.locator('#open').click();
 const modal=page.locator('dialog');await modal.waitFor();
 assert.equal(await modal.locator('input[type=checkbox]').count(),4);
 assert.equal(await modal.locator('input[type=checkbox]').nth(1).isChecked(),false);
 await modal.getByLabel('Conferi os dados',{exact:false}).check();
 const downloadPromise=page.waitForEvent('download');await modal.getByRole('button',{name:'Gerar ficha JSON'}).click();const download=await downloadPromise;
 const draft=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
 assert.equal(draft.source,source);assert.equal(draft.draftOnly,true);assert.equal(draft.publicationAuthorized,false);assert.equal(draft.profile.phone,'');assert.equal(draft.profile.instagram,'');assert.equal(draft.profile.description,'');assert.doesNotMatch(JSON.stringify(draft),/secret|11111111|22222222|instance-demo/);
 await modal.getByRole('button',{name:'Cancelar'}).click();await page.locator('#open').click();await modal.waitFor();
 await modal.getByLabel('Conferi os dados',{exact:false}).check();await page.evaluate(()=>window.changeUnit());await modal.getByRole('button',{name:'Gerar ficha JSON'}).click();await modal.getByText('O estabelecimento ou a sessão mudou.',{exact:false}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log(source+': exportação revisada, campos opcionais desmarcados, troca de unidade bloqueada, sem rede externa.');
 await ctx.close();
 }}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
