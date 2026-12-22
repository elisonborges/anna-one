from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse,parse_qs
import json,time,os
root=Path(__file__).resolve().parents[1]/'public'
a='00000000-0000-4000-8000-000000000001';b='00000000-0000-4000-8000-000000000002'
oa='10000000-0000-4000-8000-000000000001';ob='10000000-0000-4000-8000-000000000002'
orgs=[dict(id=oa,name='Alpha',display_name='Instituto Educacional AnnA One – Projetos e Serviços',master_institution_id=a,role='manager',workspace_ready=True,logo_url=''),dict(id=ob,name='Beta',display_name='Beta',master_institution_id=b,role='member',workspace_ready=True,logo_url='')]
def scenario(page,logged,master=False):
 errors=[];calls=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
  u=urlparse(r.request.url);p=u.path;query=parse_qs(u.query)
  if not p.startswith('/api/'):
   file=root/('index.html' if p=='/' else p.strip('/'))
   if file.is_file():r.fulfill(path=str(file));return
   r.abort();return
  org=query.get('org',[''])[0];calls.append((p,org))
  if p=='/api/session':
   r.fulfill(status=200 if logged else 401,json=dict(subject='member',name='Synthetic',email='synthetic@example.test',expiresAt=int(time.time())+500) if logged else dict(error='Entre pelo Portal'));return
  if p=='/api/profile/self':d={'ok':True}
  elif p=='/api/me':d={'organizations':orgs,'master':master}
  elif p=='/api/workspace/select':d={'organization':next(o for o in orgs if o['master_institution_id']==r.request.post_data_json['institution_id'])}
  elif p=='/api/me/institution':d={'institutions':[dict(id=a,name='Alpha',role='manager'),dict(id=b,name='Beta',role='teacher')]}
  elif p=='/api/projects':d={'role':'admin' if master and org==oa else 'manager' if org==oa else 'member','projects':[dict(id='project-'+org,name='Projeto Alpha' if org==oa else 'Projeto Beta',description='Synthetic',card_color='blue',card_type='project',total=1,done=0,manager_subject='member',owner_subject='member',completion_status='active',access_mode='restricted',created_at='2026-12-21T00:00:00Z')]}
  elif p=='/api/dashboard/insights':d={'summary':dict(projects=0,tasks=0,done=0,todo=0,doing=0,attention=0,overdue=0,paused_projects=0,subtasks=0,subtasks_done=0,pending_seconds=0),'projects':[],'activity':[]}
  elif p=='/api/production/dashboard':d={'cards':[]}
  elif p=='/api/attention':d={'items':[]}
  elif p=='/api/members':d={'members':[],'directory_status':'available'}
  elif p=='/api/members/sync':d={'created':1,'synchronized':2,'authorized':2}
  elif p=='/api/notifications':d={'unread':0,'notifications':[]}
  elif p=='/api/my-tasks':d={'tasks':[dict(id='task-beta',title='Tarefa Beta',project_name='Projeto Beta',status='todo')]}
  elif p=='/api/my-subtasks':d={'subtasks':[]}
  else:d={}
  r.fulfill(json=d)
 page.route('**/*',route)
 page.goto('https://nexus.test/')

 def fit(view):
  page.wait_for_timeout(100)
  info=page.evaluate("""() => ({width: innerWidth, doc: document.documentElement.scrollWidth, excess: [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth+2 && e.getBoundingClientRect().width && getComputedStyle(e).position !== 'fixed').slice(0,8).map(e=>e.id || e.className)})""")
  assert info['doc'] <= info['width']+1,(view,info)
 if not logged:
  page.locator('#portal-enter').wait_for(state='visible')
  fit('signin')
  page.locator('#signin-feedback').evaluate("(el)=>el.textContent='Mensagem de validação de sessão'")
  assert page.locator('#signin-feedback').is_visible()
 else:
  page.locator('#app').wait_for(state='visible')
  page.locator('#projects-list .project-card').first.wait_for(state='attached')
  fit('overview')
  assert page.locator('#org').is_visible()
  assert page.locator('#dash-project').is_visible()
  assert page.locator('#dash-period').is_visible()
  assert page.locator('.nexus-footer').is_visible()
  if page.viewport_size['width']<=850:
   page.locator('#mobile-menu-toggle').click()
   assert page.locator('#mobile-menu-toggle').get_attribute('aria-expanded')=='true'
   page.keyboard.press('Escape')
   assert page.locator('#mobile-menu-toggle').get_attribute('aria-expanded')=='false'
  else:
   page.locator('#sidebar-toggle').click()
   assert 'sidebar-collapsed' in page.locator('#app').get_attribute('class')
   fit('collapsed')
   page.locator('#sidebar-toggle').click()
  page.locator('#theme').click()
  fit('dark')
  page.locator('#theme').click()
  for view in ['projects','calendar','mytasks','team','reports','notifications','approvals','overview']:
   if page.viewport_size['width']<=850: page.locator('#mobile-menu-toggle').click()
   page.locator('#nexus-sidebar [data-view='+view+']').click()
   page.locator('#'+view).wait_for(state='visible')
   fit(view)
  if os.environ.get('NEXUS_SCREENSHOTS'):
   page.screenshot(path='/tmp/nexus-087-after-overview-'+str(page.viewport_size['width'])+'.png')
 assert not errors,errors
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in [320,390,768,1024,1440]:
  for logged in [False,True]:
   page=browser.new_page(viewport={'width':width,'height':600 if width==320 else 900})
   scenario(page,logged,True)
   page.close()
  print(f'{width}px: login, navegação, painel, sete seções e tema aprovados')
 browser.close()
