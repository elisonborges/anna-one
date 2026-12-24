from playwright.sync_api import sync_playwright
from pathlib import Path
import json, urllib.parse, os
html=(Path(__file__).resolve().parents[2]/'app'/'analytics-acesso.html').read_text()
ORG='00000000-0000-4000-8000-000000000031'
ACTOR='00000000-0000-4000-8000-000000000041'
PROP='00000000-0000-4000-8000-000000000011'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox'])
    for width,height in [(1280,800),(390,844)]:
        page=browser.new_page(viewport={'width':width,'height':height})
        state={'approved':False,'revision':0,'history':[]}; posts=[]; denied=[False]; mode=['master']; errors=[]; bad_pilot=[False]; pilot_gets=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        def handler(route):
            req=route.request; u=urllib.parse.urlparse(req.url)
            headers={'Access-Control-Allow-Origin':'https://annaone.com.br','Access-Control-Allow-Credentials':'true','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
            def response(body,status=200):
                route.fulfill(status=status,content_type='application/json',headers=headers,body=json.dumps(body))
            if req.method=='OPTIONS': return route.fulfill(status=204,headers=headers,body='')
            if u.path=='/app/analytics-acesso.html': return route.fulfill(status=200,content_type='text/html',body=html)
            if u.path.endswith('/auth/token'): return response({'token':'abc.def.ghi'})
            if u.path=='/v1/portal/context':
                role=mode[0]
                return response({'authenticated':True,'master':role=='master','institutions':[{'id':ORG,'name':'Piloto fictício','collection_approved':state['approved'],'role':role,'permissions':{'report':True,'properties':role in ('master','institution_admin'),'governance':role=='master','retention':role in ('master','institution_admin')}}]}) if not denied[0] else response({'error':'module_not_released'},403)
            if u.path=='/v1/collection/governance':
                assert urllib.parse.parse_qs(u.query)['organization']==[ORG]
                if req.method=='POST':
                    d=req.post_data_json; posts.append(d)
                    if d['expected_revision']!=state['revision']: return response({'error':'decision_conflict'},409)
                    state['approved']=d['approved'];state['revision']+=1
                    state['history'].insert(0,{'revision':state['revision'],'approved':d['approved'],'reason':d['reason'],'actor_user_id':ACTOR,'reviewed':d['reviewed'],'disabled_properties':0,'occurred_at':'2026-12-24T04:00:00Z'})
                return response({'organization':ORG,**state})
            if u.path=='/v1/privacy/retention':
                q=urllib.parse.parse_qs(u.query)
                assert req.method=='GET' and q['organization']==[ORG]
                pilot_gets.append((int(q['raw_days'][0]),int(q['usage_days'][0])))
                return response({'organization':('wrong-scope' if bad_pilot[0] else ORG),'preview_only':True,'automatic_deletion':False,'raw_days':int(q['raw_days'][0]),'usage_days':int(q['usage_days'][0]),'raw':{'total':10,'eligible':2},'usage':{'total':20,'eligible':3},'raw_cutoff':'2026-09-25T04:00:00Z','usage_cutoff':'2025-12-24'})
            if u.path=='/v1/properties':
                assert req.method=='GET'
                return response({'tenant':'Piloto fictício','collection_approved':state['approved'],'properties':[{'id':PROP,'name':'Site de teste','origin':'https://invalid.example','category':'web','enabled':False}]})
            if u.path=='/v1/report': return response({'tenant':'Piloto fictício','days':7,'property':None,'metrics':{'views':0,'sessions':0,'visitors':0,'active_seconds':0,'conversions':0},'properties':[],'daily':[],'usage':{'accepted':0,'rejected':0,'duplicates':0}})
            return route.fulfill(status=200,body='',content_type='text/css' if u.path.endswith('.css') else 'text/plain')
        page.route('**/*',handler)
        page.on('dialog',lambda dlg:dlg.accept())
        page.goto('https://annaone.com.br/app/analytics-acesso.html')
        page.get_by_text('Coleta bloqueada',exact=True).wait_for()
        assert page.locator('#gov-action').is_disabled()
        assert page.locator('#pilot-review').is_visible()
        assert page.locator('#pilot-prepare').is_disabled()
        page.locator('#pilot-refresh').click()
        page.get_by_text('Aceite pendente · coleta bloqueada',exact=True).wait_for()
        assert '1 cadastrada(s) · 0 ativa(s)' in page.locator('#pilot-evidence').inner_text()
        assert '10 evento(s) · 20 contador(es)' in page.locator('#pilot-evidence').inner_text()
        page.locator('#pilot-property').select_option(PROP)
        page.locator('#pilot-checks input').first.check()
        page.locator('#pilot-prepare').click()
        summary=page.locator('#pilot-summary').input_value()
        assert 'sem aceite' in summary and 'Site de teste' in summary and '[x]' in summary and '[ ]' in summary
        assert 'Este roteiro não autoriza nenhuma ação' in summary
        assert len(posts)==0 and state['revision']==0 and pilot_gets[-1]==(90,365)
        bad_pilot[0]=True
        page.locator('#pilot-refresh').click()
        page.get_by_text('Resposta de retenção inválida.',exact=True).wait_for()
        assert page.locator('#pilot-prepare').is_disabled()
        assert page.locator('#pilot-summary').input_value()==''
        assert page.locator('#pilot-evidence').inner_text()==''
        bad_pilot[0]=False
        page.locator('#pilot-refresh').click()
        page.get_by_text('Aceite pendente · coleta bloqueada',exact=True).wait_for()
        assert page.locator('#pilot-checks input').first.is_checked()==False
        page.locator('#retention-preview').click()
        page.get_by_text('Simulação concluída. Nenhum registro alterado.',exact=True).wait_for()
        assert '2 elegível(is) de 10 registro(s)' in page.locator('#retention-result').inner_text()
        assert '3 elegível(is) de 20 registro(s)' in page.locator('#retention-result').inner_text()
        page.locator('#retention-raw').select_option('365')
        page.locator('#retention-usage').select_option('90')
        page.locator('#retention-preview').click()
        page.get_by_text('O prazo dos contadores não pode ser menor que o dos eventos.',exact=True).wait_for()
        assert len(posts)==0
        page.locator('#gov-reason').fill('Revisão fictícia autorizada')
        assert page.locator('#gov-action').is_disabled()
        page.locator('#gov-reviewed').check()
        assert page.locator('#gov-action').is_enabled()
        page.locator('#gov-action').click()
        page.get_by_text('Coleta aprovada',exact=True).wait_for()
        assert page.locator('#pilot-prepare').is_disabled() and page.locator('#pilot-summary').input_value()==''
        assert posts[0]=={'expected_revision':0,'approved':True,'reason':'Revisão fictícia autorizada','reviewed':True}
        page.get_by_text('Site de teste — Desativada').wait_for()
        assert page.get_by_role('button',name='Ativar',exact=True).is_enabled()
        page.locator('#gov-reason').fill('Revogação fictícia da autorização')
        page.locator('#gov-action').click()
        page.get_by_text('Coleta bloqueada',exact=True).wait_for()
        page.get_by_role('button',name='Ativar',exact=True).wait_for()
        assert page.get_by_role('button',name='Ativar',exact=True).is_disabled()
        assert posts[1]['approved']==False and posts[1]['expected_revision']==1
        assert page.locator('#gov-history article').count()==2
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        mode[0]='institution_admin';page.reload();page.get_by_text('Administrador institucional autorizado · 1 organização(ões) vinculada(s).',exact=True).wait_for()
        assert not page.locator('#collection-governance').is_visible() and page.locator('#property-admin').is_visible() and page.locator('#retention-panel').is_visible()
        assert not page.locator('#pilot-review').is_visible()
        mode[0]='consultation';page.reload();page.get_by_text('Consulta autorizada',exact=False).wait_for()
        assert not page.locator('#collection-governance').is_visible() and not page.locator('#property-admin').is_visible() and not page.locator('#retention-panel').is_visible()
        assert not page.locator('#pilot-review').is_visible()
        page.locator('#load').click();page.get_by_text('Piloto fictício · Consolidado',exact=False).wait_for()
        denied[0]=True;page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");page.get_by_text('Acesso não liberado ou sessão encerrada.',exact=True).wait_for()
        assert not page.locator('#portal-controls').is_visible()
        assert not page.locator('#pilot-review').is_visible()
        page.reload();page.get_by_text('Acesso institucional não liberado.',exact=True).wait_for()
        assert not page.locator('#collection-governance').is_visible()
        assert not page.locator('#retention-panel').is_visible()
        assert not errors,errors
        print(f'{width}x{height}: aprovação, revogação, justificativa, propriedade desativada, histórico, retenção, três perfis, revogação, roteiro consultivo Master, inconsistência rejeitada e largura OK')
        page.close()
    browser.close()

