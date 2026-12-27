from playwright.sync_api import sync_playwright
import json,base64,time
origin='http://127.0.0.1:8080'
flags={'chat':True,'skills':True,'webSearch':True,'vision':True,'tts':True}
state={'format':'anna-virtual-policy-v1','revision':0,'flags':flags.copy(),'updatedAt':None,'history':[]};writes=[];stale={'yes':False}
def token(id):return 'h.'+base64.urlsafe_b64encode(json.dumps({'sub':id,'exp':int(time.time())+3600}).encode()).decode().rstrip('=')+'.s'
def route_factory(id):
 def fixture(route):
    url=route.request.url
    if url.startswith(origin+'/'):return route.continue_()
    headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET,PUT,OPTIONS'}
    if route.request.method=='OPTIONS':return route.fulfill(status=204,headers=headers)
    if url.startswith('https://esm.sh/@neondatabase/auth'):
        session={'data':{'user':{'id':id,'email':'qa@example.test'},'session':{'access_token':token(id)}}}
        return route.fulfill(status=200,content_type='text/javascript',headers={'Access-Control-Allow-Origin':'*'},body='export function createAuthClient(){return {getSession:async()=>('+json.dumps(session)+')}}')
    if url.endswith('/admin/virtual-policy'):
        assert route.request.headers.get('authorization','').startswith('Bearer ')
        if id!='master':return route.fulfill(status=403,headers=headers,content_type='application/json',body=json.dumps({'error':'Acesso Master necessário.'}))
        if route.request.method=='PUT':
            data=route.request.post_data_json
            if stale['yes']:return route.fulfill(status=409,headers=headers,content_type='application/json',body=json.dumps({'error':'Política alterada por outro administrador.'}))
            assert data['expectedRevision']==state['revision'];writes.append(data);old=state['flags'].copy();state.update(revision=state['revision']+1,flags=data['flags'],updatedAt='2026-12-27T01:00:00Z')
            state['history'].insert(0,{'revision':state['revision'],'updatedAt':state['updatedAt'],'reason':data['reason'],'before':old,'after':data['flags']})
        return route.fulfill(status=200,headers=headers,content_type='application/json',body=json.dumps({**state,'changed':route.request.method=='PUT'}))
    return route.abort()
 return fixture
with sync_playwright() as p:
 b=p.chromium.launch(args=['--no-sandbox']);c=b.new_context(viewport={'width':390,'height':900});c.route('**/*',route_factory('master'));page=c.new_page();page.goto(origin+'/app/virtual-admin.html')
 page.locator('#virtualAdminPanel').wait_for(state='visible',timeout=15000)
 assert page.locator('#savePolicy').is_disabled();page.locator('#flag-vision').uncheck();page.locator('#policyReason').fill('Teste institucional isolado');assert page.locator('#savePolicy').is_disabled();page.locator('#policyConfirm').check();page.locator('#savePolicy').click()
 page.wait_for_function("document.querySelector('#policyRevision').textContent.includes('Revisão 1')")
 assert len(writes)==1 and not state['flags']['vision'];assert 'Teste institucional isolado' in page.locator('#policyHistory').inner_text()
 for width in [320,390,768,1024,1440,1600]:
    page.set_viewport_size({'width':width,'height':900});assert page.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1'),f'Overflow {width}'
 stale['yes']=True;page.locator('#flag-tts').uncheck();page.locator('#policyReason').fill('Outro teste');page.locator('#policyConfirm').check();page.locator('#savePolicy').click();page.locator('#virtualAdminPanel').wait_for(state='hidden');assert 'Política alterada' in page.locator('#virtualAdminStatus').inner_text() and len(writes)==1
 page.locator('#reloadPolicy').click();page.locator('#virtualAdminPanel').wait_for(state='visible');assert page.locator('#flag-tts').is_checked() and not page.locator('#flag-vision').is_checked()
 c.close();c=b.new_context();c.route('**/*',route_factory('teacher'));page=c.new_page();page.goto(origin+'/app/virtual-admin.html');page.get_by_text('Acesso Master necessário.',exact=True).wait_for();assert page.locator('#virtualAdminPanel').is_hidden() and len(writes)==1
 print('OK Master, confirmação, revisão e histórico, conflito, recuperação e seis larguras, não-Master bloqueado; serviços simulados.')
 c.close();b.close()
