import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,existsSync} from 'node:fs';
const root=new URL('../../../',import.meta.url),read=f=>readFileSync(new URL(f,root),'utf8');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync),required=process.env.ANNA_BROWSER_REQUIRED==='1';
const mkid=x=>'10000000-0000-4000-8000-'+String(x).padStart(12,'0');
const rows=Array.from({length:52},(_,i)=>({category:'finance',kind:'installment',entry_id:mkid(i+1),target_id:mkid(i+1),company_id:null,reference:'FIN-'+String(i+1).padStart(8,'0')+' · parcela 1',title:'Recebível fictício '+(i+1),reason:'Recebível em aberto',due_on:'2026-12-25',amount:'100.01',priority:'today'}));
test('Central: five responsive widths, filtering, pagination and exact read-only navigation',{skip:!required&&!chrome,timeout:120000},async()=>{
 const {chromium}=await import('playwright-core'),browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try{
  const html=read('app/business/index.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+read('styles.css')+read('app/business/business.css')+'</style></head>');
  const code=read('app/business/portal-display.js').replace(/export /g,'')+'\n'+read('app/business/pending-center.js').replace(/^import .*$/gm,'').replace(/export /g,'');
  for(const width of [390,768,1024,1363,1600]){
   const page=await browser.newPage({viewport:{width,height:936}});await page.route('**/*',r=>r.abort());let errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setContent(html);
   await page.evaluate(()=>{for(const id of ['presentation','areas','access']){const e=document.getElementById(id);if(e)e.hidden=true;}document.getElementById('painel').hidden=false;document.getElementById('workspace').hidden=false;document.getElementById('view-pending-center').hidden=false;});
   await page.addScriptTag({content:`(()=>{${code};const rows=${JSON.stringify(rows)};const known=(x)=>rows.filter(r=>(!x.get('category')||r.category===x.get('category'))&&(!x.get('priority')||r.priority===x.get('priority'))&&(!x.get('q')||(r.reference+' '+r.title+' '+r.reason).toLowerCase().includes(x.get('q').toLowerCase())));const request=async(path)=>{if(path==='/v1/context')return {pending_center:true};window.lastPendingPath=path;const x=new URL(path,'https://business.example').searchParams,page=Number(x.get('page')),filtered=known(x);return {schema_version:1,as_of:'2026-12-25',horizon_days:30,limit:50,total:52,filtered_total:filtered.length,counts:{overdue:0,today:52,upcoming:0,review:0},category_counts:{finance:52},items:filtered.slice((page-1)*50,page*50),read_only:true,automatic_actions:false,page}};const panel=createPendingCenter({host:document.getElementById('pc-content'),refresh:document.getElementById('pc-refresh'),status:document.getElementById('pc-status'),request,authorized:()=>true,navigate:x=>{window.pendingTarget=x;}});panel.load();})();`});
   const host=page.locator('#pc-content');await host.getByText('Página 1 de 2',{exact:true}).waitFor();assert.equal(await host.locator('.pending-row').count(),50);
   let size=await host.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));assert.ok(size.width<=width+2,JSON.stringify(size));
   await host.getByRole('button',{name:'Próxima',exact:true}).click();await host.getByText('Página 2 de 2',{exact:true}).waitFor();assert.equal(await host.locator('.pending-row').count(),2);
   await host.getByRole('button',{name:/Consultar FIN-00000051/}).click();assert.deepEqual(await page.evaluate(()=>window.pendingTarget),{view:'finance',kind:'installment',target_id:mkid(51),company_id:null});
   await host.getByRole('searchbox',{name:'Buscar'}).fill('FIN-00000003');await host.getByRole('button',{name:'Filtrar',exact:true}).click();await host.getByText('Página 1 de 1',{exact:true}).waitFor();assert.equal(await host.locator('.pending-row').count(),1);
   assert.equal(await host.getByText('25/12/2026',{exact:true}).count(),1);assert.equal(errors.length,0,errors.join('\n'));
   console.log('Pending Center layout',width,JSON.stringify(size));await page.close();
  }
 }finally{await browser.close();}
});
