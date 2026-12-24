import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=p=>readFileSync(new URL('../../../'+p,import.meta.url),'utf8');
test('painel só é exibido após sessão central e projeção Business confirmada',()=>{
 const js=read('app/business/business.js'),load=js.slice(js.indexOf('async function load(){'),js.indexOf('function showView('));
 assert.ok(load.indexOf("await authorize(jwt)")<load.indexOf("'/v1/master-registry'"));
 assert.ok(load.indexOf("projection?.scope_complete!==true")<load.indexOf('authorized=true'));
 assert.ok(load.indexOf("if([401,403].includes(response.status))throw new AccessError")>=0);
 assert.ok(!load.includes("read('/v1/admin/institution-groups'"));
 assert.ok(js.includes("institutions.filter(x=>x.status==='active'&&!linked.has(x.id.toLowerCase()))"));
});
test('login único: somente destinos fixos do Business e demais módulos',()=>{
 const script=read('app/login-neon.html');
 const expr=script.match(/const destination=(.*);/)[1];
 const route=query=>vm.runInNewContext(expr,{params:new URLSearchParams(query),sdReturn:'central=1',invReturn:'/inventory/'});
 assert.equal(route('next=business'),'./business/#painel');
 assert.equal(route('next=business-portal'),'./business/portal.html');
 assert.equal(route('next=master'),'./admin-master-preview.html');
 assert.equal(route('next=analytics'),'./analytics-acesso.html');
 assert.equal(route('next=inventory'),'/inventory/');
 assert.equal(route('next=service-desk'),'/service-desk/login.html?central=1');
 assert.equal(route('next=https://external.invalid'),'./');
 assert.ok(read('app/business/index.html').includes('login-neon.html?next=business'));
 assert.ok(read('app/business/portal.html').includes('login-neon.html?next=business-portal'));
});
