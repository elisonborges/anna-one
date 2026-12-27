from pathlib import Path
from playwright.sync_api import sync_playwright
from urllib.parse import urlparse
code=Path('assets/anna-virtual-widget.js').read_text()
with sync_playwright() as p:
    browser=p.chromium.launch()
    for host,educational in [('https://annaone.com.br/app/',False),('https://labpc.annaone.com.br/aprender/',True),('https://elisonborges.github.io/labpc/',True),('https://eduplay.annaone.com.br/',False),('https://outside.invalid/labpc/',False)]:
        for width,height in [(320,568),(390,844),(768,1024),(1440,900),(844,390)]:
            page=browser.new_page(viewport={'width':width,'height':height})
            page.route('**/*',lambda route:route.fulfill(status=200,content_type='text/html',body='<html><head></head><body><button id="outside">Outra ação</button></body></html>'))
            page.goto(host)
            page.add_script_tag(content=code)
            page.add_script_tag(content=code)
            launch=page.get_by_role('button',name='Converse com a AnnA')
            assert launch.count()==1
            launch.click()
            panel=page.get_by_role('dialog')
            assert panel.is_visible()
            assert page.evaluate("document.activeElement.getAttribute('aria-label')")=='Fechar assistente'
            link=panel.get_by_role('link',name='Iniciar conversa')
            parsed=urlparse(link.get_attribute('href'))
            assert parsed.hostname=='anna-virtual-teste.elisonborg.workers.dev'
            assert parsed.query==('origem=labpc' if educational else '')
            assert link.get_attribute('rel')=='noopener noreferrer'
            assert panel.bounding_box()['width']<=width
            assert panel.bounding_box()['y']>=0
            page.keyboard.press('Escape')
            assert not panel.is_visible()
            assert launch.get_attribute('aria-expanded')=='false'
            launch.click()
            page.locator('#outside').click()
            assert not panel.is_visible()
            assert page.evaluate("document.activeElement.id")=='outside'
            page.close()
    browser.close()
print('25 cenários de widget, contexto LabPC, teclado, foco e responsividade aprovados.')
