from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse,parse_qs
import json,time,os
root=Path(__file__).resolve().parents[1]/'public'
a='00000000-0000-4000-8000-000000000001';b='00000000-0000-4000-8000-000000000002'
oa='10000000-0000-4000-8000-000000000001';ob='10000000-0000-4000-8000-000000000002'
orgs=[dict(id=oa,name='Alpha',display_name='Instituto Educacional AnnA One – Projetos e Serviços',master_institution_id=a,role='manager',workspace_ready=True,logo_url=''),dict(id=ob,name='Beta',display_name='Beta',master_institution_id=b,role='member',workspace_ready=True,logo_url='')]
def scenario(page,logged,master=False):
 task_ids=['task-a','task-b'];revision=0;plan=[]
 tasks=[dict(id=task_ids[0],title='Preparar material',status='done',priority='medium',description='',labels=[],assignees=[],subtask_total=0,subtask_done=0),dict(id=task_ids[1],title='Entregar projeto',status='todo',priority='medium',description='',labels=[],assignees=[],subtask_total=0,subtask_done=0)]
 errors=[];calls=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
  nonlocal plan,revision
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
  elif p=='/api/projects':d={'role':'admin' if master else 'member','projects':[dict(id='project-'+org,name='Projeto Alpha' if org==oa else 'Projeto Beta',description='Synthetic',card_color='blue',card_type='project',total=1,done=0,manager_subject='member',owner_subject='member',completion_status='active',access_mode='restricted',created_at='2026-12-21T00:00:00Z')]}
  elif p.endswith('/tasks') and p.startswith('/api/projects/'):d={'tasks':tasks,'role':'admin' if master else 'member'}
  elif p.endswith('/members') and p.startswith('/api/cards/'):d={'members':[],'restricted':True}
  elif p.endswith('/schedule'):
   if r.request.method=='PUT':
    payload=r.request.post_data_json
    assert payload['revision']==revision and master
    revision+=1;plan=payload['plan']
   d={'revision':revision,'editable':master,'tasks':tasks,'plan':plan,'duration_days':2 if plan else 0,'items':[dict(x,critical=True,slack_days=0,duration_days=0 if x['milestone'] else 2,date_conflict=False,waiting=False) for x in plan]}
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


 page.locator('#app').wait_for(state='visible')
 if page.viewport_size['width']<=850:page.locator('#mobile-menu-toggle').click()
 page.locator('#nexus-sidebar [data-view=projects]').click()
 page.locator('.project-card-open').first.click()
 page.locator('#board').wait_for(state='visible')
 page.locator('#schedule-toggle').click()
 page.locator('#schedule-content').wait_for(state='visible')
 assert page.locator('#schedule-form').is_visible()==master
 if master:
  page.locator('#schedule-task').select_option('task-a')
  page.locator('#schedule-start').fill('2027-01-01')
  page.locator('#schedule-end').fill('2027-01-02')
  page.locator('#schedule-save').click()
  page.wait_for_function("document.querySelector('#schedule-feedback').textContent==='Cronograma salvo.'")
  assert revision==1
  page.locator('#schedule-task').select_option('task-b')
  page.locator('#schedule-milestone').check()
  page.locator('#schedule-start').fill('2027-01-03')
  page.locator('#schedule-predecessors input').check()
  page.locator('#schedule-save').click()
  page.wait_for_function("document.querySelectorAll('.schedule-row').length===2")
  assert plan[1]['predecessors']==['task-a'] and plan[1]['start']==plan[1]['end'] and plan[1]['milestone']
  assert 'Marco' in page.locator('#schedule-chart').inner_text()
  page.locator('#schedule-refresh').click()
  page.locator('#schedule-content').wait_for(state='visible')
  assert page.locator('.schedule-row').count()==2
  page.locator('#schedule-task').select_option('task-a')
  page.locator('#schedule-remove').click()
  assert 'Retire primeiro' in page.locator('#schedule-feedback').inner_text()
  assert revision==2
  page.locator('#schedule-task').select_option('task-b')
  page.locator('#schedule-remove').click()
  page.wait_for_function("document.querySelectorAll('.schedule-row').length===1")
  assert revision==3 and len(plan)==1 and len(tasks)==2
 else:
  assert not page.locator('#schedule-save').is_visible()
  assert 'Consulta disponível' in page.locator('#schedule-feedback').inner_text()
 assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1"),page.viewport_size
 page.locator('#theme').click()
 assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
 if os.environ.get('NEXUS_SCREENSHOTS'):page.screenshot(path='/tmp/nexus88-gantt-'+str(page.viewport_size['width'])+'.png')
 page.locator('#schedule-toggle').click()
 assert not page.locator('#project-schedule').is_visible()
 assert not errors,errors
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in [390,1440]:
  for admin in [True,False]:
   page=browser.new_page(viewport={'width':width,'height':900})
   scenario(page,True,admin)
   page.close()
  print(f'{width}px: Gantt admin/save/marco/link/reload/removal and member read-only/tema')
 browser.close()
