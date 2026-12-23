import assert from 'node:assert/strict';import {chromium} from 'playwright-core';import chrome from '@sparticuz/chromium';import {createServer} from 'node:http';import {readFile} from 'node:fs/promises';import {extname,join} from 'node:path';
const server=createServer(async(req,res)=>{try{const p=new URL(req.url,'http://localhost').pathname;const content=await readFile(join(process.cwd(),p));res.setHeader('Content-Type',({'.html':'text/html','.mjs':'text/javascript','.svg':'image/svg+xml'})[extname(p)]||'text/plain');res.end(content)}catch{res.writeHead(404);res.end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:await chrome.executablePath(),args:chrome.args,headless:true});const base='http://127.0.0.1:'+server.address().port;
try{const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',contract='reception-flow';
for(const w of [1440,390,320]){
 const page=await browser.newPage({viewport:{width:w,height:900}});let enabled=false,revision='0',posts=0,errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.route('https://esm.sh/**',r=>r.fulfill({contentType:'text/javascript',body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"fixture"},session:{access_token:"a.b.c"}}})})',headers:{'access-control-allow-origin':'*'}}));
 await page.route('https://tnvghprwltbziivlxeod.supabase.co/**',route=>{const u=new URL(route.request().url()),mode=u.searchParams.get('mode');const response=(json,status=200)=>route.fulfill({json,status,headers:{'access-control-allow-origin':'*'}});
 if(mode==='governance_master'&&!u.searchParams.has('institution_id'))return response({institutions:[{id:a,name:'A'}]});
 if(mode==='governance_master')return response({rows:[{contract_code:contract,allowed:false,revision:0,request_state:'none'}],history:[]});
 if(mode==='governance_native_master'&&route.request().method()==='POST'){posts++;const x=route.request().postDataJSON();assert.equal(x.institution_id,a);assert.equal(x.expected_revision,revision);assert.equal(x.expected_enabled,enabled);enabled=x.enabled;revision=String(Number(revision)+1);return response({status:'confirmed',audit_recorded:true})}
 return response({rows:[{contract_code:contract,state:'observed',enabled,available:enabled,revision,can_change:true,can_enable:true},{contract_code:'inventory-service-desk',state:'unit_control'}],recent:[],checked_at:new Date().toISOString()})});
 await page.goto(base+'/connect/governance.html');await page.getByRole('button',{name:'Habilitar na origem'}).waitFor();assert.equal(posts,0);
 await page.getByRole('button',{name:'Habilitar na origem'}).click();await page.getByText('Habilitada na origem',{exact:true}).waitFor();assert.equal(posts,1);
 await page.getByRole('button',{name:'Desativar na origem'}).click();await page.getByText('Desativada na origem',{exact:true}).waitFor();assert.equal(posts,2);
 assert.equal(await page.getByText('Controle por unidade no Service Desk',{exact:true}).count(),1);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);await page.close()
}
console.log('3 native browser scenarios passed.');
}finally{await browser.close();server.close()}