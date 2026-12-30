import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base=process.env.BASE_URL||'http://127.0.0.1:8080';
const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
const modules=[['AnnA Beauty Pro','beauty-pro','barber/','Piloto técnico'],['AnnA Commerce','commerce','gestao-comercial/','Piloto técnico'],['AnnA Food','food','#recursos','Em planejamento'],['AnnA Auto','auto','#recursos','Em planejamento']];
try{
 for(const width of [320,390,768,1024,1440]){
  const page=await browser.newPage({viewport:{width,height:800}});
  await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/');await page.locator('#v2-count').getByText('30 soluções e serviços').waitFor();
  await page.locator('.v2-filters').getByRole('button',{name:'Negócios',exact:true}).click();
  await page.getByText('4 soluções e serviços',{exact:true}).waitFor();
  assert.equal(await page.locator('#modulos .v2-card:visible').count(),4);
  assert.equal(await page.locator('#servicos .v2-card:visible').count(),0);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'home overflow '+width);
  await page.locator('#v2-search').fill('commerce');await page.getByText('1 solução ou serviço',{exact:true}).waitFor();
  await page.locator('#v2-search').fill('');
  const links=await page.locator('#modulos .v2-card:visible a').evaluateAll(a=>a.map(x=>x.getAttribute('href')));
  assert.equal(links.length,4);
  for(const [name,slug,cta,status] of modules){
   assert(links.includes('app/'+slug+'-apresentacao.html'));
   const resp=await page.goto(base+'/app/'+slug+'-apresentacao.html');assert.equal(resp.status(),200);
   await page.getByRole('heading',{name,exact:true}).waitFor();assert((await page.locator('.status').innerText()).includes(status));
   const illustration={ 'beauty-pro':'.mini-calendar',commerce:'.pos-table',food:'.kitchen-board',auto:'.vehicle-card'}[slug];
   assert(await page.locator(illustration).isVisible(),slug+' missing specific product illustration');
   assert.equal(await page.locator('.scene figcaption').count(),1);
   assert(await page.locator('.scene figcaption').isVisible());
   assert(await page.locator('.scene').evaluate(el=>{
    const caption=el.querySelector('figcaption').getBoundingClientRect();
    return [...el.querySelector('.scene-composition').children].filter(x=>!x.matches('.scene-orbit')).every(x=>x.getBoundingClientRect().bottom<=caption.top+1);
   }),slug+' illustration covers its caption at '+width);

   assert(await page.locator('.scene').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;}),slug+' illustration offscreen');
   assert.equal(await page.locator('.features .feature').count(),6);assert.equal(await page.locator('.steps li').count(),4);
   assert.equal(await page.locator('.actions .primary').getAttribute('href'),cta);
   assert(await page.locator('.anna-brand').isVisible());assert(await page.locator('.anna-institutional-footer').isVisible());
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),slug+' overflow '+width);
   if(width<1000){await page.locator('.anna-menu').click();assert(await page.getByRole('link',{name:'Voltar aos módulos'}).isVisible());await page.locator('.anna-menu').click()}
   if(cta==='#recursos'){await page.locator('.actions .primary').click();assert(page.url().endsWith('#recursos'));assert(await page.locator('#recursos').isVisible());}
   else {const url=base+'/app/'+cta;const response=await page.request.get(url);assert.equal(response.status(),200)}
  }
  assert.deepEqual(errors,[]);await page.close();console.log(width+'px: catálogo, busca, filtro, quatro apresentações, CTAs, cabeçalho e rodapé OK');
 }
 const page=await browser.newPage();await page.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
 for(const [alias,slug] of [['barber','beauty-pro'],['beauty-pro','beauty-pro'],['gestao-comercial','commerce'],['commerce','commerce'],['food','food'],['auto','auto']]){
  await page.goto(base+'/app/modulo-preview.html?modulo='+alias+'#recursos');await page.waitForURL('**/'+slug+'-apresentacao.html#recursos');assert(await page.locator('#recursos').isVisible());
 }
 await page.close();console.log('6 aliases de apresentação conferidos');
}finally{await browser.close()}
