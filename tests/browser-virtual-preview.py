from playwright.sync_api import sync_playwright
import os
with sync_playwright() as p:
 b=p.chromium.launch(args=['--no-sandbox']);page=b.new_page();page.goto('http://127.0.0.1:8080/app/modulo-preview.html?modulo=virtual')
 page.locator('.virtual-preview').wait_for();assert page.locator('#services .service').count()==6
 assert page.locator('#actions a').nth(0).get_attribute('href')=='https://anna-virtual-teste.elisonborg.workers.dev/'
 assert page.locator('#actions a').nth(1).get_attribute('href')=='virtual-admin.html'
 assert page.locator('#actions .module-label').evaluate('(e)=>getComputedStyle(e).color')=='rgb(12, 38, 70)'
 assert 'Piloto técnico' in page.locator('#actions').inner_text() and 'Homologação' in page.locator('#module-next-steps').inner_text()
 for w in [320,390,768,1024,1440,1600]:
  page.set_viewport_size({'width':w,'height':900});assert page.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1'),w
 page.goto('http://127.0.0.1:8080/app/modulo-preview.html?modulo=inventory');assert page.locator('.virtual-preview').count()==0 and 'AnnA Inventory' in page.locator('#title').inner_text()
 print('OK apresentação Virtual, 6 cards/6 larguras, links e Inventory preservado')
 b.close()
