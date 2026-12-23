import assert from 'node:assert/strict';import {chromium} from 'playwright-core';import chrome from '@sparticuz/chromium';import {createServer} from 'node:http';import {readFile} from 'node:fs/promises';import {extname,join} from 'node:path';
const server=createServer(async(req,res)=>{try{const p=new URL(req.url,'http://localhost').pathname;const content=await readFile(join(process.cwd(),p));res.setHeader('Content-Type',({'.html':'text/html','.mjs':'text/javascript','.json':'application/json','.svg':'image/svg+xml'})[extname(p)]||'text/plain');res.end(content)}catch{res.writeHead(404);res.end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:await chrome.executablePath(),args:chrome.args,headless:true});const base='http://127.0.0.1:'+server.address().port;
const org='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',operation='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',contract='reception-flow';
try{for(const scenario of [{master:true,width:1440},{master:true,width:390},{master:true,width:320},{master:false,width:390}]){
 const page=await browser.newPage({viewport:{width:scenario.width,height:900}});let review=null,posts=[],errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://esm.sh/**',r=>r.fulfill({contentType:'text/javascript',body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"fixture"},session:{access_token:"a.b.c"}}})})',headers:{'access-control-allow-origin':'*'}}));
 await page.route('https://anna-one-auditoria.elisonborg.workers.dev/**',r=>r.fulfill({json:{admin_authorized:scenario.master},headers:{'access-control-allow-origin':'*'}}));
 await page.route('https://tnvghprwltbziivlxeod.supabase.co/**',route=>{const u=new URL(route.request().url()),mode=u.searchParams.get('mode');const response=(json,status=200)=>route.fulfill({json,status,headers:{'access-control-allow-origin':'*'}});
 if(mode==='governance_master'&&!scenario.master)return response({error:'forbidden'},403);
 if((mode==='governance_master'&&!u.searchParams.has('institution_id'))||mode==='governance_context')return response({authorized:true,institutions:[{id:org,name:'A'}]});
 if(mode==='governance_master'||mode==='governance_institution')return response({rows:[{contract_code:contract,allowed:true,revision:1,request_state:'none'}],history:[]});
 if(mode==='governance_review_master'){const b=route.request().postDataJSON();assert.equal(b.institution_id,org);assert.equal(b.operation_id,operation);posts.push(b);review={review_id:b.review_id,outcome:'differs_from_requested',event_id:7,observed_enabled:false,reviewed_at:new Date().toISOString()};return response({ok:true,result:review})}
 if(mode==='record_detail')return response({event:{id:7,event_type:'integration_error',severity:'warning',summary:'Comando requer conferência',occurred_at:new Date().toISOString(),context:{native_operation_id:operation,contract_code:contract,original_status:'uncertain'}},occurrence:null,actions:[]});
 if(mode==='diagnostic')return response({checks:{authorization:{status:'ok'}},overall:'ready'});
 if(mode==='health')return response({services:[]});
 if(mode==='occurrence_summary')return response({counts:{open:0,in_progress:0,resolved:0,reopened:0},total:0,latest:[]});
 return response({rows:[{contract_code:contract,state:'observed',enabled:false,available:false,revision:'0',can_change:scenario.master,can_enable:scenario.master}],recent:scenario.master?[{operation_id:operation,contract_code:contract,requested_enabled:true,status:'uncertain',created_at:new Date().toISOString(),reviewable:true,latest_review:review}]:[],checked_at:new Date().toISOString()})
 });
 await page.goto(base+'/connect/governance.html');await page.getByText('Política consultada',{exact:true}).waitFor();assert.equal(posts.length,0);
 if(scenario.master){await page.getByText('Resultado original: Resultado incerto',{exact:false}).waitFor();await page.getByRole('button',{name:'Conferir estado atual'}).click();await page.getByText('Última conferência: Estado atual diverge do solicitado',{exact:false}).waitFor();assert.equal(posts.length,1);assert.equal(await page.getByText('Resultado original: Resultado incerto',{exact:false}).count(),1);const link=page.getByRole('link',{name:'Ver evento de conferência'});assert.equal(await link.getAttribute('href'),'admin.html?event_id=7#events');if(scenario.master){await link.click();await page.getByText('Evento de origem #7',{exact:true}).waitFor();assert.equal(await page.getByText('Comando requer conferência',{exact:true}).count(),1);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.goto(base+'/connect/index.html');await page.locator('#grid .card').first().waitFor();await page.locator('#q').fill('Inventory');assert.ok(await page.locator('#grid .card').count()>0);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));}}
 else assert.equal(await page.getByRole('button',{name:'Conferir estado atual'}).count(),0);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);await page.close()
}
console.log('4 browser cases approved; Master review, deep link and institutional denial.');
}finally{await browser.close();server.close()}
