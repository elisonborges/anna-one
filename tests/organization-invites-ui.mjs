import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true}),base="http://127.0.0.1:8080",token="a".repeat(64),recipient="teste@example.invalid";
async function pageFor(mode,width=360){
 const page=await browser.newPage({viewport:{width,height:850}}),errors=[],calls=[];let session=mode==="verified"?{user:{email:recipient,emailVerified:true}}:mode==="wrong"?{user:{email:"outra@example.invalid",emailVerified:true}}:null;
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("https://**/*",async route=>{
 const u=new URL(route.request().url()),method=route.request().method(),headers={"access-control-allow-origin":base,"access-control-allow-credentials":"true","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"GET,POST,OPTIONS"};
 if(method==="OPTIONS")return route.fulfill({status:204,headers});
 const body=method==="POST"?route.request().postDataJSON():null;calls.push({path:u.pathname,body});
 let d,status=200;
 if(u.pathname.endsWith("/organization-invitation")){
  if(body.action==="inspect"){assert.equal(body.token,token);d=mode==="expired"?{error:"Convite indisponível"}:{invitation:{institution_name:"Escola fictícia",display_name:"Pessoa fictícia",email:recipient,requested_role:"teacher"}};if(mode==="expired")status=409}
  else {assert.equal(body.action,"accept");assert.equal(route.request().headers().authorization,"Bearer test-jwt");d={ok:true,role:"teacher"}}
 }else if(u.pathname.endsWith("/get-session"))d=session;
 else if(u.pathname.endsWith("/sign-up/email")){assert.equal(body.email,recipient);d={user:{email:recipient,emailVerified:false}}}
 else if(u.pathname.endsWith("/send-verification-otp"))d={ok:true};
 else if(u.pathname.endsWith("/verify-email")){assert.equal(body.otp,"123456");d={ok:true}}
 else if(u.pathname.endsWith("/sign-in/email")){assert.equal(body.email,recipient);session={user:{email:recipient,emailVerified:true}};d=session}
 else if(u.pathname.endsWith("/token"))d={token:"test-jwt"};
 else if(u.pathname.endsWith("/sign-out")){session=null;d={ok:true}}
 else return route.abort();
 return route.fulfill({status,headers,contentType:"application/json",body:JSON.stringify(d)});
 });
 await page.goto(base+"/app/convite-profissional.html#"+token);return {page,errors,calls};
}
try{
 for(const width of [1280,360]){
 const {page,calls,errors}=await pageFor("verified",width);await page.locator("#accept").waitFor();assert.equal(await page.locator("#acceptButton").isDisabled(),true);
 assert.equal(calls.filter(c=>c.body?.action==="accept").length,0);
 await page.locator("#consent").check();await page.locator("#acceptButton").click();await page.locator("#complete").waitFor();assert.equal(new URL(page.url()).hash,"");assert.equal(calls.filter(c=>c.body?.action==="accept").length,1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await page.close();
 }
 const n=await pageFor("new");await n.page.locator("#choose").waitFor();await n.page.locator("#signupChoice").click();await n.page.locator("#password").fill("Ficticia1234");await n.page.locator("#confirmPassword").fill("Ficticia1234");await n.page.locator("#signupForm button").click();await n.page.locator("#verify").waitFor();await n.page.locator("#sendCode").click();await n.page.locator("#otp").fill("123456");await n.page.locator("#verifyCode").click();await n.page.locator("#signin").waitFor();await n.page.locator("#signinPassword").fill("Ficticia1234");await n.page.locator("#signinForm button").click();await n.page.locator("#accept").waitFor();assert.equal(n.calls.filter(c=>c.body?.action==="accept").length,0);await n.page.locator("#consent").check();await n.page.locator("#acceptButton").click();await n.page.locator("#complete").waitFor();await n.page.close();
 const wrong=await pageFor("wrong");await wrong.page.locator("#wrong").waitFor();assert.equal(await wrong.page.locator("#accept").isVisible(),false);await wrong.page.locator("#switchWrong").click();await wrong.page.locator("#choose").waitFor();await wrong.page.close();
 const expired=await pageFor("expired");await expired.page.waitForFunction(()=>document.getElementById("status").textContent.includes("indisponível"));assert.equal(await expired.page.locator("#choose").isVisible(),false);await expired.page.close();
 console.log("Aceite explícito, conta nova, OTP, conta existente, sessão divergente e expiração aprovados.");
}finally{await browser.close()}
